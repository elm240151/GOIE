import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameRecord, SessionRecord } from '@gdys/shared';
import { JsonFileScoreStore, MemoryScoreStore } from './scoreStore';

const rec: GameRecord = {
  at: '2026-09-26T10:00:00.000Z',
  roomId: '123456',
  winnerId: 'p0',
  players: [
    { id: 'p0', name: 'A', roleId: 'skywalker', score: 2 },
    { id: 'p1', name: 'B', roleId: 'elm-yao', score: -1 },
  ],
};

describe('ScoreStore', () => {
  it('内存实现：增查', async () => {
    const store = new MemoryScoreStore();
    expect(await store.list()).toEqual([]);
    await store.add(rec);
    expect(await store.list()).toEqual([rec]);
  });

  it('JSON 文件实现：读写落盘，文件缺失当空', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gdys-scores-'));
    try {
      const store = new JsonFileScoreStore(join(dir, 'scores.json'));
      expect(await store.list()).toEqual([]); // 不存在 → 空
      await store.add(rec);
      expect(await store.list()).toEqual([rec]);
      expect(readFileSync(join(dir, 'scores.json'), 'utf8')).toContain('123456');
      await store.add({ ...rec, roomId: '654321' });
      expect(await store.list()).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('房间聚合战绩：新增/更新、按 id 删除与清空全部', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gdys-sessions-'));
    try {
      const store = new JsonFileScoreStore(join(dir, 'scores.json'));
      const s1: SessionRecord = {
        id: 'sess-1',
        roomCode: '111111',
        mode: 'match',
        startedAt: '2026-12-10T10:00:00.000Z',
        updatedAt: '2026-12-10T10:05:00.000Z',
        players: [
          { id: 'p0', name: '草鱼', totalScore: 1 },
          { id: 'p1', name: '妞妞', totalScore: -1 },
        ],
        rounds: [
          {
            round: 1,
            endedAt: '2026-12-10T10:05:00.000Z',
            winnerId: 'p0',
            players: [
              { id: 'p0', name: '草鱼', roleId: 'skywalker', score: 1 },
              { id: 'p1', name: '妞妞', roleId: 'elm-yao', score: -1 },
            ],
          },
        ],
      };
      const s2: SessionRecord = { ...s1, id: 'sess-2', roomCode: '222222', updatedAt: '2026-12-10T10:10:00.000Z' };
      await store.upsertSession(s1);
      await store.upsertSession(s2);
      expect((await store.listSessions()).map((s) => s.id)).toEqual(['sess-2', 'sess-1']);

      expect(await store.deleteSession('sess-1')).toBe(true);
      expect(await store.deleteSession('missing')).toBe(false);
      expect((await store.listSessions()).map((s) => s.id)).toEqual(['sess-2']);

      await store.clearSessions();
      expect(await store.listSessions()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
