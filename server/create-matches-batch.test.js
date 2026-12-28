const test = require('node:test');
const assert = require('node:assert/strict');
const { parseConfig, createMatchesBatch } = require('./create-matches-batch');

const templates = {
  10: { id: 10, game_id: 1, mode_id: 2, title: '5 Taka #1', entry_fee: 5, prize_pool: 100, player_limit: 20, status: 'upcoming', room_id: 'template-room', room_password: 'template-secret', rules: 'Rule A', prize_mode: 'fixed', platform_fee_percent: 0, kill_reward: 0, prize_split_json: '[50,30,20]', refund_on_cancel: true },
  20: { id: 20, game_id: 1, mode_id: 2, title: '10 Taka #1', entry_fee: 10, prize_pool: 200, player_limit: 30, status: 'completed', room_id: 'historical-room', room_password: 'historical-secret', rules: 'Rule B', prize_mode: 'entry_pool', platform_fee_percent: 5, kill_reward: 1, prize_split_json: '[60,40]', refund_on_cancel: false }
};

function config(overrides = {}) {
  return parseConfig({
    MATCH_BATCH_ID: 'dec28-morning-01',
    MATCH_DATE: '2026-12-29',
    FIRST_MATCH_TIME: '08:00',
    MATCH_TEMPLATE_IDS: '20,20,10,10',
    MATCH_COUNT: '4',
    MATCH_INTERVAL_MINUTES: '30',
    MATCH_DRY_RUN: 'true',
    ...overrides
  });
}

function mockDb({ collision = false, failInsertAt = null } = {}) {
  const state = { writes: [], inserted: [], slots: [], markers: new Set(), lockTail: Promise.resolve(), calls: [], commitCount: 0 };
  const db = {
    transaction: async fn => {
      let releaseLock;
      const pendingInserted = [];
      const pendingMarkers = new Set();
      const tx = {
        one: async (sql, params = []) => {
          if (sql.includes('SELECT value FROM settings')) return state.markers.has(params[0]) || pendingMarkers.has(params[0]) ? { value: 'used' } : null;
          if (sql.includes('MAX(match_number)')) return { n: Math.max(40, ...state.inserted.concat(pendingInserted).map(match => Number(match.match_number))) };
          if (sql.includes('SELECT * FROM matches')) return templates[params[0]] || null;
          if (sql.includes('INSERT INTO matches')) {
            if (failInsertAt === state.inserted.length + pendingInserted.length + 1) throw new Error('Simulated database insert failure');
            const row = { id: 100 + state.inserted.length + pendingInserted.length, match_number: params.at(-1), starts_at: params[5] };
            pendingInserted.push(row);
            return row;
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        many: async (sql, params = []) => {
          state.calls.push(sql);
          if (sql.includes('generate_series')) {
            const [date, time, interval, count] = params;
            const first = new Date(`${date}T${time}+06:00`);
            state.slots = Array.from({ length: count }, (_, slot) => ({
              slot,
              starts_at: new Date(first.getTime() + slot * interval * 60_000)
            }));
            return state.slots;
          }
          if (sql.includes('WHERE starts_at=ANY')) {
            const rows = state.inserted.concat(pendingInserted).filter(match => state.slots.some(slot => slot.starts_at.getTime() === match.starts_at.getTime()));
            if (collision) rows.push({ id: 9, starts_at: state.slots[0].starts_at });
            return rows;
          }
          if (sql.includes('WHERE id=ANY')) return state.inserted.concat(pendingInserted);
          throw new Error(`Unexpected query: ${sql}`);
        },
        exec: async (sql, params = []) => {
          state.calls.push(sql);
          if (sql.includes('advisory')) {
            const previous = state.lockTail;
            state.lockTail = new Promise(resolve => { releaseLock = resolve; });
            await previous;
            state.writes.push('advisory lock');
            return { rowCount: 1 };
          }
          if (sql.includes('LOCK TABLE')) {
            state.writes.push('table lock');
            return { rowCount: 1 };
          }
          if (sql.includes('INSERT INTO settings')) {
            if (state.markers.has(params[0]) || pendingMarkers.has(params[0])) return { rowCount: 0 };
            pendingMarkers.add(params[0]);
            return { rowCount: 1 };
          }
          if (sql.includes('SET TRANSACTION READ ONLY')) {
            state.calls.push('read-only transaction');
            return { rowCount: 0 };
          }
          throw new Error(`Unexpected execution: ${sql}`);
        }
      };
      try {
        const result = await fn(tx);
        state.inserted.push(...pendingInserted);
        state.markers = new Set([...state.markers, ...pendingMarkers]);
        state.writes.push(...pendingInserted.map(() => 'insert match'));
        if (pendingMarkers.size) state.writes.push('settings marker');
        state.commitCount++;
        return result;
      } finally {
        releaseLock?.();
      }
    }
  };
  return { db, state };
}

test('dry-run previews Dhaka times and groups equal fees without writing', async () => {
  const { db, state } = mockDb();
  const result = await createMatchesBatch(db, config({
    MATCH_TEMPLATE_IDS: '20,20,20,20,10,10,10,10',
    MATCH_COUNT: '8'
  }));

  assert.deepEqual(result.map(match => match.entryFee), [5, 5, 10, 10, 5, 5, 10, 10]);
  assert.equal(result[0].prizePool, 100);
  assert.equal(result[0].playerLimit, 20);
  assert.equal(result[0].rules, 'Rule A');
  assert.equal(result[2].prizePool, 200);
  assert.equal(result[2].prizeMode, 'entry_pool');
  assert.deepEqual(result.map(match => match.scheduledDhaka), [
    '2026-12-29 08:00',
    '2026-12-29 08:30',
    '2026-12-29 09:00',
    '2026-12-29 09:30',
    '2026-12-29 10:00',
    '2026-12-29 10:30',
    '2026-12-29 11:00',
    '2026-12-29 11:30'
  ]);
  assert.deepEqual(result.map(match => match.startsAt.toISOString()), [
    '2026-12-29T02:00:00.000Z',
    '2026-12-29T02:30:00.000Z',
    '2026-12-29T03:00:00.000Z',
    '2026-12-29T03:30:00.000Z',
    '2026-12-29T04:00:00.000Z',
    '2026-12-29T04:30:00.000Z',
    '2026-12-29T05:00:00.000Z',
    '2026-12-29T05:30:00.000Z'
  ]);
  assert.ok(result.every(match => match.id === null));
  assert.deepEqual(state.writes, []);
  assert.ok(state.calls.includes('SET TRANSACTION READ ONLY'));
});

test('apply inserts and verifies every match ID and start time', async () => {
  const { db, state } = mockDb();
  const result = await createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' }));

  assert.deepEqual(result.map(match => match.id), [100, 101, 102, 103]);
  assert.deepEqual(result.map(match => match.startsAt.toISOString()), state.inserted.map(match => match.starts_at.toISOString()));
  assert.deepEqual(result.map(match => match.startsAt.toISOString()), [
    '2026-12-29T02:00:00.000Z',
    '2026-12-29T02:30:00.000Z',
    '2026-12-29T03:00:00.000Z',
    '2026-12-29T03:30:00.000Z'
  ]);
  assert.equal(state.writes.filter(write => write === 'insert match').length, 4);
  assert.ok(state.writes.includes('advisory lock'));
  assert.ok(state.writes.includes('table lock'));
  assert.ok(state.writes.includes('settings marker'));
});

test('a repeated batch ID is rejected without duplicate inserts', async () => {
  const { db, state } = mockDb();
  await createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' }));
  await assert.rejects(createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' })), /Batch ID .* was already used/);
  assert.equal(state.inserted.length, 4);
});

test('concurrent executions with the same batch ID serialize and insert once', async () => {
  const { db, state } = mockDb();
  const results = await Promise.allSettled([
    createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' })),
    createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' }))
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  assert.equal(state.inserted.length, 4);
});

test('an occupied start time blocks the batch before insertion', async () => {
  const { db, state } = mockDb({ collision: true });
  await assert.rejects(createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' })), /Scheduled time already has a match/);
  assert.deepEqual(state.inserted, []);
  assert.equal(state.writes.includes('insert match'), false);
});

test('template settings are copied and completed templates remain unchanged', async () => {
  const { db, state } = mockDb();
  const completedBefore = structuredClone(templates[20]);
  const result = await createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' }));
  const highFee = result.find(match => match.entryFee === 10);
  assert.equal(highFee.prizePool, 200);
  assert.equal(highFee.playerLimit, 30);
  assert.equal(highFee.rules, 'Rule B');
  assert.equal(highFee.prizeMode, 'entry_pool');
  assert.equal(templates[20].status, 'completed');
  assert.deepEqual(templates[20], completedBefore);
  assert.equal(state.inserted.length, 4);
});

test('database insertion failure rolls back every match and batch marker', async () => {
  const { db, state } = mockDb({ failInsertAt: 3 });
  await assert.rejects(createMatchesBatch(db, config({ MATCH_DRY_RUN: 'false' })), /Simulated database insert failure/);
  assert.deepEqual(state.inserted, []);
  assert.equal(state.markers.size, 0);
});

test('match count must match the number of requested template IDs', () => {
  assert.throws(() => config({ MATCH_COUNT: '3' }), /must equal the number of template IDs/);
});

test('fee sequence repeats without changing template prices', async () => {
  const { db, state } = mockDb();
  const result = await createMatchesBatch(db, config({
    MATCH_TEMPLATE_IDS: '20,10,20,10,20,10,20,10',
    MATCH_COUNT: '8'
  }));
  assert.deepEqual(result.map(m => m.entryFee), [5,5,10,10,5,5,10,10]);
  assert.deepEqual(result.map(m => m.templateId), [10,10,20,20,10,10,20,20]);
  assert.deepEqual(state.writes, []);
});

test('reject insufficient fee templates before inserting', async () => {
  const { db, state } = mockDb();
  await assert.rejects(createMatchesBatch(db, config({
    MATCH_TEMPLATE_IDS: '10,10,10,10', MATCH_DRY_RUN: 'false'
  })), /Not enough templates/);
  assert.deepEqual(state.inserted, []);
});
