import type { PublicUser } from '../../shared/types';
import { Mutex } from '../storage/lock';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { usersFilePath } from '../storage/paths';
import { nowIso } from '../utils';
import type { GitHubProfile } from './github';
import type { GoogleProfile } from './google';

export interface UserRecord extends PublicUser {
  storageKey: string;
  createdAt: string;
  lastLoginAt: string;
}

interface UsersFile {
  version: 1;
  users: UserRecord[];
}

function publicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    provider: user.provider,
    login: user.login,
    name: user.name,
    avatarUrl: user.avatarUrl,
  };
}

export { publicUser };

export class UserStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();

  constructor(dataDir: string) {
    this.filePath = usersFilePath(dataDir);
  }

  private async read(): Promise<UsersFile> {
    const file = await readJsonFile<UsersFile>(this.filePath, () => ({ version: 1, users: [] }));
    return { version: 1, users: Array.isArray(file.users) ? file.users : [] };
  }

  async getById(id: string): Promise<UserRecord | null> {
    const file = await this.read();
    return file.users.find((user) => user.id === id) ?? null;
  }

  async upsertGitHub(profile: GitHubProfile): Promise<UserRecord> {
    const id = `github:${profile.githubId}`;
    if (!/^\d{1,30}$/.test(profile.githubId)) throw new Error('Invalid GitHub user id');

    return this.mutex.run(async () => {
      const file = await this.read();
      const now = nowIso();
      const index = file.users.findIndex((user) => user.id === id);
      const record: UserRecord = {
        id,
        provider: 'github',
        storageKey: `gh-${profile.githubId}`,
        login: profile.login,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        createdAt: index >= 0 ? file.users[index].createdAt : now,
        lastLoginAt: now,
      };
      if (index >= 0) file.users[index] = record;
      else file.users.push(record);
      await writeJsonAtomic(this.filePath, file);
      return record;
    });
  }

  async upsertDemo(profile: { key: string; login: string; name: string }): Promise<UserRecord> {
    if (!/^[a-z0-9-]{1,40}$/.test(profile.key)) throw new Error('Invalid demo profile');
    const id = `demo:${profile.key}`;
    return this.mutex.run(async () => {
      const file = await this.read();
      const now = nowIso();
      const index = file.users.findIndex((user) => user.id === id);
      const record: UserRecord = {
        id,
        provider: 'demo',
        storageKey: `demo-${profile.key}`,
        login: profile.login,
        name: profile.name,
        avatarUrl: null,
        createdAt: index >= 0 ? file.users[index].createdAt : now,
        lastLoginAt: now,
      };
      if (index >= 0) file.users[index] = record;
      else file.users.push(record);
      await writeJsonAtomic(this.filePath, file);
      return record;
    });
  }

  async upsertGoogle(profile: GoogleProfile): Promise<UserRecord> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(profile.googleId)) {
      throw new Error('Invalid Google user id');
    }
    const id = `google:${profile.googleId}`;
    return this.mutex.run(async () => {
      const file = await this.read();
      const now = nowIso();
      const index = file.users.findIndex((user) => user.id === id);
      const record: UserRecord = {
        id,
        provider: 'google',
        storageKey: `google-${profile.googleId}`,
        login: profile.login,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        createdAt: index >= 0 ? file.users[index].createdAt : now,
        lastLoginAt: now,
      };
      if (index >= 0) file.users[index] = record;
      else file.users.push(record);
      await writeJsonAtomic(this.filePath, file);
      return record;
    });
  }
}
