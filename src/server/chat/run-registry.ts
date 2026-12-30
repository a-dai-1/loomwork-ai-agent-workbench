import { randomUUID } from 'node:crypto';
import type { ChatStreamEvent, ToolCallView } from '../../shared/types';
import { AppError } from '../errors';

export interface RunHandle {
  runId: string;
  userId: string;
  controller: AbortController;
}

interface PendingApproval {
  resolve: (approved: boolean) => void;
  reject: (error: Error) => void;
}

interface RunRecord {
  runId: string;
  userId: string;
  controller: AbortController;
  conversationId: string | null;
  approvals: Map<string, PendingApproval>;
}

export function createAbortError(): Error {
  const error = new Error('The run was cancelled.');
  error.name = 'AbortError';
  return error;
}

/**
 * Tracks in-flight Agent runs for approval and cancellation. Pending approvals
 * are intentionally memory-only and single-use.
 */
export class RunRegistry {
  private readonly runs = new Map<string, RunRecord>();

  create(userId: string): RunHandle {
    const runId = randomUUID();
    const controller = new AbortController();
    this.runs.set(runId, {
      runId,
      userId,
      controller,
      conversationId: null,
      approvals: new Map(),
    });
    return { runId, userId, controller };
  }

  private ownedRun(runId: string, userId: string): RunRecord | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    return run;
  }

  bindConversation(runId: string, userId: string, conversationId: string): void {
    const run = this.ownedRun(runId, userId);
    if (run) run.conversationId = conversationId;
  }

  hasActiveConversation(userId: string, conversationId: string): boolean {
    for (const run of this.runs.values()) {
      if (run.userId === userId && run.conversationId === conversationId) return true;
    }
    return false;
  }

  async requestApproval(
    runId: string,
    userId: string,
    toolCall: ToolCallView,
    emit: (event: ChatStreamEvent) => void,
  ): Promise<boolean> {
    const run = this.ownedRun(runId, userId);
    if (!run || run.controller.signal.aborted) throw createAbortError();
    const approvalId = randomUUID();
    const pendingToolCall: ToolCallView = { ...toolCall, status: 'pending_approval' };
    return new Promise<boolean>((resolve, reject) => {
      run.approvals.set(approvalId, { resolve, reject });
      try {
        emit({ type: 'approval_required', approvalId, toolCall: pendingToolCall });
      } catch (error) {
        run.approvals.delete(approvalId);
        reject(error instanceof Error ? error : new Error('Could not emit approval event.'));
      }
    });
  }

  resolveApproval(runId: string, approvalId: string, userId: string, approved: boolean): void {
    const run = this.ownedRun(runId, userId);
    if (!run) throw new AppError('RUN_NOT_FOUND', 404, 'Agent run not found.');
    const pending = run.approvals.get(approvalId);
    if (!pending) {
      throw new AppError(
        'APPROVAL_NOT_FOUND',
        404,
        'Approval request not found or already handled.',
      );
    }
    run.approvals.delete(approvalId);
    pending.resolve(approved);
  }

  /** Request cancellation without closing the HTTP stream, so a final partial result can be sent. */
  cancel(runId: string, userId: string): void {
    const run = this.ownedRun(runId, userId);
    if (!run) throw new AppError('RUN_NOT_FOUND', 404, 'Agent run not found.');
    run.controller.abort();
    this.rejectApprovals(run);
  }

  finish(runId: string, userId: string): void {
    const run = this.ownedRun(runId, userId);
    if (!run) return;
    this.rejectApprovals(run);
    this.runs.delete(runId);
  }

  abortAll(): void {
    for (const run of this.runs.values()) {
      run.controller.abort();
      this.rejectApprovals(run);
    }
    this.runs.clear();
  }

  private rejectApprovals(run: RunRecord): void {
    for (const pending of run.approvals.values()) {
      pending.reject(createAbortError());
    }
    run.approvals.clear();
  }
}
