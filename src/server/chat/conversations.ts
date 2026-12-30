import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { LIMITS } from '../../shared/constants';
import type { ChatMessage, ConversationDetail, ConversationSummary } from '../../shared/types';
import { AppError } from '../errors';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { assertConversationId, safeJoin } from '../storage/paths';
import { nowIso, truncateText } from '../utils';

interface ConversationsFile {
  version: 1;
  conversations: ConversationSummary[];
}

interface MessagesFile {
  version: 1;
  messages: ChatMessage[];
}

export function deriveConversationTitle(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  return truncateText(clean, 48) || 'New conversation';
}

export class ConversationStore {
  private readonly indexPath: string;
  private readonly messagesDir: string;
  private readonly mutex = new Mutex();

  constructor(userRoot: string) {
    const chatRoot = safeJoin(userRoot, 'chat');
    this.indexPath = safeJoin(chatRoot, 'conversations.json');
    this.messagesDir = safeJoin(chatRoot, 'messages');
  }

  private async readIndex(): Promise<ConversationsFile> {
    const file = await readJsonFile<ConversationsFile>(this.indexPath, () => ({
      version: 1,
      conversations: [],
    }));
    return {
      version: 1,
      conversations: Array.isArray(file.conversations) ? file.conversations : [],
    };
  }

  private messagePath(conversationId: string): string {
    return safeJoin(this.messagesDir, `${assertConversationId(conversationId)}.json`);
  }

  private async readMessages(conversationId: string): Promise<ChatMessage[]> {
    const file = await readJsonFile<MessagesFile>(this.messagePath(conversationId), () => ({
      version: 1,
      messages: [],
    }));
    return Array.isArray(file.messages) ? file.messages : [];
  }

  async list(): Promise<ConversationSummary[]> {
    const file = await this.readIndex();
    return [...file.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getSummary(conversationId: string): Promise<ConversationSummary> {
    let id: string;
    try {
      id = assertConversationId(conversationId);
    } catch {
      throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
    }
    const file = await this.readIndex();
    const summary = file.conversations.find((item) => item.id === id);
    if (!summary) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
    return summary;
  }

  async getDetail(conversationId: string): Promise<ConversationDetail> {
    const conversation = await this.getSummary(conversationId);
    return { conversation, messages: await this.readMessages(conversation.id) };
  }

  async create(title?: string): Promise<ConversationSummary> {
    return this.mutex.run(async () => {
      const file = await this.readIndex();
      const now = nowIso();
      const cleanTitle = truncateText(
        (title ?? '').replace(/\s+/g, ' ').trim() || 'New conversation',
        LIMITS.conversationTitleChars,
      );
      const summary: ConversationSummary = {
        id: randomUUID(),
        title: cleanTitle,
        createdAt: now,
        updatedAt: now,
        messageCount: 0,
      };
      file.conversations.push(summary);
      await writeJsonAtomic(this.indexPath, file);
      await writeJsonAtomic(this.messagePath(summary.id), {
        version: 1,
        messages: [],
      } satisfies MessagesFile);
      return { ...summary };
    });
  }

  async appendMessages(
    conversationId: string,
    newMessages: ChatMessage[],
  ): Promise<ConversationSummary> {
    return this.mutex.run(async () => {
      const id = assertConversationId(conversationId);
      const file = await this.readIndex();
      const index = file.conversations.findIndex((item) => item.id === id);
      if (index < 0) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
      const messages = await this.readMessages(id);
      messages.push(...newMessages);
      const summary: ConversationSummary = {
        ...file.conversations[index],
        messageCount: messages.length,
        updatedAt: nowIso(),
      };
      file.conversations[index] = summary;
      await writeJsonAtomic(this.messagePath(id), { version: 1, messages } satisfies MessagesFile);
      await writeJsonAtomic(this.indexPath, file);
      return { ...summary };
    });
  }

  async rename(conversationId: string, title: string): Promise<ConversationSummary> {
    return this.mutex.run(async () => {
      const id = assertConversationId(conversationId);
      const file = await this.readIndex();
      const index = file.conversations.findIndex((item) => item.id === id);
      if (index < 0) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
      const summary: ConversationSummary = {
        ...file.conversations[index],
        title: title.replace(/\s+/g, ' ').trim(),
        updatedAt: nowIso(),
      };
      file.conversations[index] = summary;
      await writeJsonAtomic(this.indexPath, file);
      return { ...summary };
    });
  }

  async remove(conversationId: string): Promise<void> {
    await this.mutex.run(async () => {
      const id = assertConversationId(conversationId);
      const file = await this.readIndex();
      const index = file.conversations.findIndex((item) => item.id === id);
      if (index < 0) throw new AppError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
      file.conversations.splice(index, 1);
      await writeJsonAtomic(this.indexPath, file);
      await rm(this.messagePath(id), { force: true });
    });
  }
}
