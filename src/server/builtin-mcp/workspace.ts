import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';
import { safeJoin } from '../storage/paths';

const MAX_FILE_BYTES = 2_000_000;
const MAX_WRITE_CHARS = 500_000;
const DEFAULT_READ_LIMIT = 4_000;
const MAX_READ_LIMIT = 8_000;
const DEFAULT_LIST_ENTRIES = 100;
const MAX_LIST_ENTRIES = 500;
const MAX_PATH_CHARS = 500;

export interface WorkspaceListResult {
  path: string;
  entries: Array<{
    path: string;
    type: 'file' | 'directory' | 'symlink' | 'other';
    size?: number;
    modifiedAt: string;
  }>;
  truncated: boolean;
  maxEntries: number;
}

export interface WorkspaceReadResult {
  path: string;
  content: string;
  bytes: number;
  totalChars: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  truncated: boolean;
}

export interface WorkspaceWriteResult {
  path: string;
  bytes: number;
  created: boolean;
}

export interface WorkspaceDeleteResult {
  path: string;
  type: 'file' | 'directory';
  recursive: boolean;
}

function isInside(base: string, target: string): boolean {
  return target === base || target.startsWith(`${base}${path.sep}`);
}

function displayPath(root: string, absolute: string): string {
  const relative = path.relative(root, absolute);
  return relative ? relative.split(path.sep).join('/') : '.';
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

/**
 * A small local filesystem sandbox for the built-in MCP.
 * Only relative paths beneath <workspaceRoot>/workspace are accepted. Symlinks are
 * never followed or written through.
 */
export class WorkspaceFiles {
  private readonly configuredRoot: string;

  constructor(userRoot: string) {
    this.configuredRoot = safeJoin(userRoot, 'workspace');
  }

  get rootPath(): string {
    return this.configuredRoot;
  }

  private async ensureRoot(): Promise<string> {
    await mkdir(this.configuredRoot, { recursive: true, mode: 0o700 });
    return realpath(this.configuredRoot);
  }

  private validateRawPath(raw: string): void {
    if (raw.length > MAX_PATH_CHARS) throw new Error('The path is too long.');
    if (raw.includes('\0')) throw new Error('The path contains an invalid character.');
    if (path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('\\\\')) {
      throw new Error('Only relative paths inside the workspace are allowed.');
    }
  }

  private async resolveExisting(
    raw: string,
    allowRoot: boolean,
  ): Promise<{ realRoot: string; absolute: string; display: string; stats: Stats }> {
    this.validateRawPath(raw);
    const realRoot = await this.ensureRoot();
    const candidate = path.resolve(realRoot, raw === '' ? '.' : raw);
    if (!isInside(realRoot, candidate)) throw new Error('The path is outside the workspace.');
    if (!allowRoot && candidate === realRoot) {
      throw new Error('Provide a file or folder path inside the workspace.');
    }
    let stats: Stats;
    try {
      stats = await lstat(candidate);
    } catch (error) {
      if (isMissing(error)) throw new Error(`Path not found: ${displayPath(realRoot, candidate)}`);
      throw new Error('The path could not be accessed.');
    }
    if (stats.isSymbolicLink()) throw new Error('Symbolic links are not allowed in the workspace.');
    const absolute = await realpath(candidate);
    if (!isInside(realRoot, absolute)) throw new Error('The path is outside the workspace.');
    return { realRoot, absolute, display: displayPath(realRoot, candidate), stats };
  }

  private async resolveForWrite(raw: string): Promise<{
    realRoot: string;
    absolute: string;
    display: string;
    existing: Stats | null;
  }> {
    this.validateRawPath(raw);
    const realRoot = await this.ensureRoot();
    const candidate = path.resolve(realRoot, raw === '' ? '.' : raw);
    if (!isInside(realRoot, candidate)) throw new Error('The path is outside the workspace.');
    if (candidate === realRoot) throw new Error('The workspace root cannot be written as a file.');

    let probe = path.dirname(candidate);
    for (;;) {
      try {
        await lstat(probe);
        break;
      } catch (error) {
        if (!isMissing(error)) throw new Error('The parent folder could not be accessed.');
        const parent = path.dirname(probe);
        if (parent === probe) throw new Error('The parent folder could not be resolved.');
        probe = parent;
      }
    }
    const probeReal = await realpath(probe);
    if (!isInside(realRoot, probeReal)) throw new Error('The path is outside the workspace.');
    const parent = path.dirname(candidate);
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const realParent = await realpath(parent);
    if (!isInside(realRoot, realParent)) throw new Error('The path is outside the workspace.');

    const absolute = path.join(realParent, path.basename(candidate));
    let existing: Stats | null = null;
    try {
      existing = await lstat(absolute);
    } catch (error) {
      if (!isMissing(error)) throw new Error('The target path could not be accessed.');
    }
    if (existing) {
      if (existing.isSymbolicLink()) {
        throw new Error('Symbolic links are not allowed in the workspace.');
      }
      if (existing.isDirectory()) throw new Error('The target path is a folder, not a file.');
    }
    const resolved = existing ? await realpath(absolute) : absolute;
    if (!isInside(realRoot, resolved)) throw new Error('The path is outside the workspace.');
    return {
      realRoot,
      absolute: resolved,
      display: displayPath(realRoot, candidate),
      existing,
    };
  }

  async list(input: {
    path?: string;
    recursive?: boolean;
    maxEntries?: number;
  }): Promise<WorkspaceListResult> {
    const maxEntries = input.maxEntries ?? DEFAULT_LIST_ENTRIES;
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_LIST_ENTRIES) {
      throw new Error(`maxEntries must be an integer between 1 and ${MAX_LIST_ENTRIES}.`);
    }
    const recursive = input.recursive === true;
    const root = await this.resolveExisting(input.path ?? '.', true);
    if (!root.stats.isDirectory()) throw new Error('The path is not a folder.');

    const entries: WorkspaceListResult['entries'] = [];
    const queue: Array<{ absolute: string; display: string }> = [
      { absolute: root.absolute, display: root.display },
    ];
    let truncated = false;

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      let names: string[];
      try {
        names = (await readdir(current.absolute)).sort((left, right) => left.localeCompare(right));
      } catch {
        throw new Error(`Folder could not be read: ${current.display}`);
      }
      for (const name of names) {
        const absolute = path.join(current.absolute, name);
        const display = displayPath(root.realRoot, absolute);
        let stats: Stats;
        try {
          stats = await lstat(absolute);
        } catch {
          continue;
        }
        if (entries.length >= maxEntries) {
          truncated = true;
          return {
            path: root.display,
            entries,
            truncated,
            maxEntries,
          };
        }
        const type = stats.isSymbolicLink()
          ? 'symlink'
          : stats.isDirectory()
            ? 'directory'
            : stats.isFile()
              ? 'file'
              : 'other';
        entries.push({
          path: display,
          type,
          ...(type === 'file' ? { size: stats.size } : {}),
          modifiedAt: stats.mtime.toISOString(),
        });
        if (recursive && type === 'directory') {
          queue.push({ absolute, display });
        }
      }
    }
    return { path: root.display, entries, truncated, maxEntries };
  }

  async read(input: {
    path: string;
    offset?: number;
    limit?: number;
  }): Promise<WorkspaceReadResult> {
    const offset = input.offset ?? 0;
    const limit = input.limit ?? DEFAULT_READ_LIMIT;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error('offset must be a non-negative integer.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_READ_LIMIT) {
      throw new Error(`limit must be an integer between 1 and ${MAX_READ_LIMIT}.`);
    }
    const target = await this.resolveExisting(input.path, false);
    if (!target.stats.isFile()) throw new Error('The path is not a file.');
    if (target.stats.size > MAX_FILE_BYTES) {
      throw new Error(`The file is larger than the ${MAX_FILE_BYTES}-byte read limit.`);
    }

    let buffer: Buffer;
    try {
      buffer = await readFile(target.absolute);
    } catch {
      throw new Error('The file could not be read.');
    }
    if (buffer.length > MAX_FILE_BYTES) {
      throw new Error(`The file is larger than the ${MAX_FILE_BYTES}-byte read limit.`);
    }
    if (buffer.includes(0)) {
      throw new Error('Binary files are not supported; this tool reads UTF-8 text files.');
    }
    const text = buffer.toString('utf8');
    const totalChars = text.length;
    const content = text.slice(offset, offset + limit);
    const nextOffset = offset + content.length < totalChars ? offset + content.length : null;
    return {
      path: target.display,
      content,
      bytes: buffer.length,
      totalChars,
      offset,
      limit,
      nextOffset,
      truncated: nextOffset !== null,
    };
  }

  async write(input: {
    path: string;
    content: string;
    overwrite?: boolean;
  }): Promise<WorkspaceWriteResult> {
    if (input.content.length > MAX_WRITE_CHARS) {
      throw new Error(`File content must be ${MAX_WRITE_CHARS} characters or fewer.`);
    }
    const target = await this.resolveForWrite(input.path);
    if (target.existing && input.overwrite !== true) {
      throw new Error('The file already exists. Set overwrite=true to replace its contents.');
    }
    try {
      await writeFile(target.absolute, input.content, 'utf8');
    } catch {
      throw new Error('The file could not be written.');
    }
    return {
      path: target.display,
      bytes: Buffer.byteLength(input.content, 'utf8'),
      created: target.existing === null,
    };
  }

  /** Read a complete UTF-8 text file for importing an API document. */
  async readFullText(rawPath: string, maxChars: number): Promise<{ path: string; text: string }> {
    const target = await this.resolveExisting(rawPath, false);
    if (!target.stats.isFile()) throw new Error('The path is not a file.');
    if (target.stats.size > MAX_FILE_BYTES) {
      throw new Error(`The file is larger than the ${MAX_FILE_BYTES}-byte limit.`);
    }
    let buffer: Buffer;
    try {
      buffer = await readFile(target.absolute);
    } catch {
      throw new Error('The file could not be read.');
    }
    if (buffer.length > MAX_FILE_BYTES) {
      throw new Error(`The file is larger than the ${MAX_FILE_BYTES}-byte limit.`);
    }
    if (buffer.includes(0)) {
      throw new Error('The file appears to be binary; an OpenAPI text document is required.');
    }
    const text = buffer.toString('utf8');
    if (text.length > maxChars) {
      throw new Error(`The API document exceeds the ${maxChars}-character limit.`);
    }
    return { path: target.display, text };
  }

  async remove(input: { path: string; recursive?: boolean }): Promise<WorkspaceDeleteResult> {
    const recursive = input.recursive === true;
    const target = await this.resolveExisting(input.path, false);
    const type = target.stats.isDirectory() ? 'directory' : 'file';
    if (target.stats.isDirectory()) {
      if (!recursive) {
        let entries: string[];
        try {
          entries = await readdir(target.absolute);
        } catch {
          throw new Error('The folder could not be read.');
        }
        if (entries.length > 0) {
          throw new Error(
            'The folder is not empty. Set recursive=true to delete it and its contents.',
          );
        }
        try {
          await rmdir(target.absolute);
        } catch {
          throw new Error('The folder could not be deleted.');
        }
      } else {
        try {
          await rm(target.absolute, { recursive: true, force: false });
        } catch {
          throw new Error('The folder could not be deleted.');
        }
      }
    } else {
      try {
        await unlink(target.absolute);
      } catch {
        throw new Error('The file could not be deleted.');
      }
    }
    return { path: target.display, type, recursive };
  }
}
