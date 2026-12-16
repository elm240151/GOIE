// 战绩存储：接口 + 内存实现（测试）+ JSON 文件实现（server/data/scores.json 与 sessions.json）。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { GameRecord, SessionRecord } from '@gdys/shared';

export interface ScoreStore {
  add(rec: GameRecord): Promise<void>;
  list(): Promise<GameRecord[]>;
  upsertSession(session: SessionRecord): Promise<void>;
  listSessions(): Promise<SessionRecord[]>;
  deleteSession(id: string): Promise<boolean>;
  deleteSessionRound(sessionId: string, round: number): Promise<boolean>;
  clearSessions(): Promise<void>;
}

/** 测试用内存实现 */
export class MemoryScoreStore implements ScoreStore {
  private readonly records: GameRecord[] = [];
  private readonly sessions: SessionRecord[] = [];

  async add(rec: GameRecord): Promise<void> {
    this.records.push(rec);
  }

  async list(): Promise<GameRecord[]> {
    return [...this.records];
  }

  async upsertSession(session: SessionRecord): Promise<void> {
    const idx = this.sessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) this.sessions[idx] = session;
    else this.sessions.push(session);
  }

  async listSessions(): Promise<SessionRecord[]> {
    return [...this.sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteSession(id: string): Promise<boolean> {
    const idx = this.sessions.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    this.sessions.splice(idx, 1);
    return true;
  }

  async deleteSessionRound(sessionId: string, round: number): Promise<boolean> {
    const idx = this.sessions.findIndex((s) => s.id === sessionId);
    if (idx < 0) return false;
    const s = this.sessions[idx]!;
    const nextRounds = s.rounds.filter((r) => r.round !== round);
    if (nextRounds.length === s.rounds.length) return false;
    if (nextRounds.length === 0) {
      this.sessions.splice(idx, 1);
    } else {
      this.sessions[idx] = { ...s, rounds: nextRounds };
    }
    return true;
  }

  async clearSessions(): Promise<void> {
    this.sessions.length = 0;
  }
}

/** 落盘 JSON 文件；文件不存在或损坏当作空（战绩丢失优于服务崩溃） */
export class JsonFileScoreStore implements ScoreStore {
  private readonly sessionsFile: string;
  /** 串行化磁盘写入，避免连续删除/落盘竞态相互覆盖 */
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {
    this.sessionsFile = join(dirname(file), 'sessions.json');
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.writeQueue.then(fn, fn);
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async add(rec: GameRecord): Promise<void> {
    return this.enqueue(async () => {
      const all = await this.list();
      all.push(rec);
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify(all, null, 2), 'utf8');
    });
  }

  async list(): Promise<GameRecord[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      return Array.isArray(parsed) ? (parsed as GameRecord[]) : [];
    } catch {
      return [];
    }
  }

  async upsertSession(session: SessionRecord): Promise<void> {
    return this.enqueue(async () => {
      const all = await this.listSessionsRaw();
      const idx = all.findIndex((s) => s.id === session.id);
      if (idx >= 0) all[idx] = session;
      else all.push(session);
      await mkdir(dirname(this.sessionsFile), { recursive: true });
      await writeFile(this.sessionsFile, JSON.stringify(all, null, 2), 'utf8');
    });
  }

  async listSessions(): Promise<SessionRecord[]> {
    const all = await this.listSessionsRaw();
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteSession(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const all = await this.listSessionsRaw();
      const next = all.filter((s) => s.id !== id);
      if (next.length === all.length) return false;
      await mkdir(dirname(this.sessionsFile), { recursive: true });
      await writeFile(this.sessionsFile, JSON.stringify(next, null, 2), 'utf8');
      return true;
    });
  }

  async deleteSessionRound(sessionId: string, round: number): Promise<boolean> {
    return this.enqueue(async () => {
      const all = await this.listSessionsRaw();
      const idx = all.findIndex((s) => s.id === sessionId);
      if (idx < 0) return false;
      const s = all[idx]!;
      const nextRounds = s.rounds.filter((r) => r.round !== round);
      if (nextRounds.length === s.rounds.length) return false;
      const next =
        nextRounds.length === 0
          ? all.filter((x) => x.id !== sessionId)
          : all.map((x, i) => (i === idx ? { ...s, rounds: nextRounds } : x));
      await mkdir(dirname(this.sessionsFile), { recursive: true });
      await writeFile(this.sessionsFile, JSON.stringify(next, null, 2), 'utf8');
      return true;
    });
  }

  async clearSessions(): Promise<void> {
    return this.enqueue(async () => {
      await mkdir(dirname(this.sessionsFile), { recursive: true });
      await writeFile(this.sessionsFile, '[]', 'utf8');
    });
  }

  private async listSessionsRaw(): Promise<SessionRecord[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.sessionsFile, 'utf8'));
      return Array.isArray(parsed) ? (parsed as SessionRecord[]) : [];
    } catch {
      return [];
    }
  }
}
