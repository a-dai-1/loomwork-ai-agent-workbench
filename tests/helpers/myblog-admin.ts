import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parse as parseEnv } from 'dotenv';

interface MySqlConnection {
  query(sql: string, values?: unknown[]): Promise<[unknown, unknown]>;
  end(): Promise<void>;
}

interface MySqlModule {
  createConnection(options: Record<string, unknown>): Promise<MySqlConnection>;
}

export interface TestArticleInput {
  title: string;
  summary: string;
  content: string;
  tag: string;
}

export interface MyBlogAdmin {
  insertTestArticle(input: TestArticleInput): Promise<number>;
  deleteTestArticle(id: number, title: string): Promise<void>;
  hasArticle(id: number): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Test-only fixture helper for the local myBlog database. myBlog's own
 * POST /api/blog/create currently fails because posts.postsId has no default
 * or AUTO_INCREMENT, so the live test inserts its own uniquely identified
 * temporary draft row and removes exactly that row afterwards. No schema,
 * myBlog source, or existing article is changed.
 */
export async function openMyBlogAdmin(options: {
  envPath: string;
  serverRoot: string;
}): Promise<MyBlogAdmin> {
  const env = parseEnv(await readFile(options.envPath, 'utf8'));
  const require = createRequire(path.join(options.serverRoot, 'package.json'));
  const mysql = require('mysql2/promise') as MySqlModule;
  let connection: MySqlConnection;
  try {
    connection = await mysql.createConnection({
      host: env.DB_HOST,
      port: Number(env.DB_PORT),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      supportBigNumbers: true,
    });
  } catch {
    throw new Error('Could not open the local myBlog database for the live test fixture.');
  }

  return {
    async insertTestArticle(input: TestArticleInput): Promise<number> {
      const [rows] = await connection.query('SELECT COALESCE(MAX(postsId), 0) AS maxId FROM posts');
      const first = (rows as Array<{ maxId?: number | string }>)[0];
      const id = Number(first?.maxId ?? 0) + 1;
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new Error('Could not allocate a temporary myBlog article id.');
      }
      const now = new Date();
      await connection.query(
        `INSERT INTO posts
          (postsId, title, summary, content, is_featured, status, view_count,
           published_at, created_at, updated_at, tag)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.title, input.summary, input.content, '0', '0', 0, null, now, now, input.tag],
      );
      return id;
    },

    async deleteTestArticle(id: number, title: string): Promise<void> {
      const [result] = await connection.query('DELETE FROM posts WHERE postsId = ? AND title = ?', [
        id,
        title,
      ]);
      const affected = (result as { affectedRows?: number }).affectedRows ?? 0;
      if (affected !== 1) {
        throw new Error('The temporary myBlog article could not be removed exactly once.');
      }
    },

    async hasArticle(id: number): Promise<boolean> {
      const [rows] = await connection.query('SELECT postsId FROM posts WHERE postsId = ?', [id]);
      return Array.isArray(rows) && rows.length > 0;
    },

    async close(): Promise<void> {
      await connection.end();
    },
  };
}
