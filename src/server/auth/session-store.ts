import type { UserRecord } from './user-store';
import { Mutex } from '../storage/lock';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { sessionsFilePath } from '../storage/paths';
import { generateOpaqueToken, hashToken, nowIso } from '../utils';

export const SESSION_COOKIE = 'workloom_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface SessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

interface SessionsFile {
  version: 1;
  sessions: SessionRecord[];
}

export interface CreatedSession {
  token: string;
  expiresAt: string;
}

export class SessionStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();

  constructor(dataDir: string) {
    this.filePath = sessionsFilePath(dataDir);
  }

  private async read(): Promise<SessionsFile> {
    const file = await readJsonFile<SessionsFile>(this.filePath, () => ({
      version: 1,
      sessions: [],
    }));
    return { version: 1, sessions: Array.isArray(file.sessions) ? file.sessions : [] };
  }

  private isLive(session: SessionRecord, now: number): boolean {
    return Date.parse(session.expiresAt) > now;
  }

  private findLive(
    sessions: SessionRecord[],
    now: number,
  ): {
    live: SessionRecord[];
    changed: boolean;
  } {
    const live = sessions.filter((session) => this.isLive(session, now));
    return { live, changed: live.length !== sessions.length };
  }

  async create(userId: string): Promise<CreatedSession> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const now = Date.now();
      const { live } = this.findLive(file.sessions, now);
      const token = generateOpaqueToken();
      const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
      live.push({
        tokenHash: hashToken(token),
        userId,
        createdAt: nowIso(),
        expiresAt,
      });
      // Opportunistically cap the session table for local usage.
      const bounded = live.slice(-100);
      await writeJsonAtomic(this.filePath, {
        version: 1,
        sessions: bounded,
      } satisfies SessionsFile);
      return { token, expiresAt };
    });
  }

  async resolve(token: string | undefined): Promise<UserRecord['id'] | null> {
    if (!token) return null;
    return this.mutex.run(async () => {
      const file = await this.read();
      const now = Date.now();
      const { live, changed } = this.findLive(file.sessions, now);
      const tokenHash = hashToken(token);
      const found = live.find((session) => session.tokenHash === tokenHash);
      if (changed) {
        await writeJsonAtomic(this.filePath, { version: 1, sessions: live } satisfies SessionsFile);
      }
      return found?.userId ?? null;
    });
  }

  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.mutex.run(async () => {
      const file = await this.read();
      const tokenHash = hashToken(token);
      const sessions = file.sessions.filter((session) => session.tokenHash !== tokenHash);
      await writeJsonAtomic(this.filePath, { version: 1, sessions } satisfies SessionsFile);
    });
  }
}
