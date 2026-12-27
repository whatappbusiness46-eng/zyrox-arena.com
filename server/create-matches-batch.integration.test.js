const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const testUrl = process.env.TEST_DATABASE_URL;
const mutationConfirmed = process.env.ALLOW_TEST_DATABASE_MUTATION === '1';

function placeholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function poolOptions(connectionString, options) {
  const url = new URL(connectionString);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  return {
    connectionString,
    options,
    ...(local || url.searchParams.get('sslmode') === 'disable'
      ? { ssl: false }
      : { ssl: { rejectUnauthorized: false } })
  };
}

function databaseIdentity(connectionString) {
  const url = new URL(connectionString);
  return [url.protocol, url.hostname, url.port, url.username, url.password, url.pathname].join('|');
}

test('PostgreSQL match batching preserves fixtures and verifies persisted schedules', {
  skip: !testUrl || !mutationConfirmed
    ? 'Set TEST_DATABASE_URL to a disposable database and ALLOW_TEST_DATABASE_MUTATION=1'
    : false
}, async () => {
  if (process.env.DATABASE_URL) {
    assert.notEqual(databaseIdentity(testUrl), databaseIdentity(process.env.DATABASE_URL), 'Refusing to run against DATABASE_URL');
  }
  const { Pool } = require('pg');
  const { parseConfig, createMatchesBatch } = require('./create-matches-batch');
  const schema = `zyrox_match_test_${process.pid}_${crypto.randomBytes(5).toString('hex')}`;
  const adminPool = new Pool(poolOptions(testUrl));
  let scopedPool;

  try {
    await adminPool.query(`CREATE SCHEMA "${schema}"`);
    scopedPool = new Pool(poolOptions(testUrl, `-c search_path=${schema}`));
    await scopedPool.query(`
      CREATE TABLE matches (
        id BIGSERIAL PRIMARY KEY, game_id BIGINT NOT NULL, mode_id BIGINT NOT NULL,
        title TEXT NOT NULL, entry_fee BIGINT NOT NULL, prize_pool BIGINT NOT NULL,
        starts_at TIMESTAMPTZ NOT NULL, player_limit INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'upcoming', room_id TEXT, room_password TEXT,
        room_released BOOLEAN NOT NULL DEFAULT FALSE, rules TEXT NOT NULL DEFAULT '',
        prize_mode TEXT NOT NULL DEFAULT 'fixed', platform_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
        kill_reward BIGINT NOT NULL DEFAULT 0, prize_split_json TEXT NOT NULL DEFAULT '[50,30,20]',
        refund_on_cancel BOOLEAN NOT NULL DEFAULT TRUE, payouts_published BOOLEAN NOT NULL DEFAULT FALSE,
        match_number BIGINT
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE users (id BIGINT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, password_hash TEXT NOT NULL);
      CREATE TABLE wallets (user_id BIGINT PRIMARY KEY, balance BIGINT NOT NULL, winning_balance BIGINT NOT NULL);
      CREATE TABLE match_players (
        id BIGINT PRIMARY KEY, match_id BIGINT NOT NULL, user_id BIGINT NOT NULL,
        game_name_1 TEXT NOT NULL, game_name_2 TEXT NOT NULL
      );
      CREATE TABLE results (
        id BIGINT PRIMARY KEY, match_id BIGINT NOT NULL, user_id BIGINT NOT NULL,
        rank INTEGER NOT NULL, prize BIGINT NOT NULL, kills INTEGER NOT NULL
      );
      CREATE TABLE transactions (
        id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL, type TEXT NOT NULL,
        amount BIGINT NOT NULL, reference TEXT, note TEXT
      );
    `);

    await scopedPool.query(`
      INSERT INTO matches
        (id,game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,
         room_id,room_password,room_released,rules,prize_mode,platform_fee_percent,
         kill_reward,prize_split_json,refund_on_cancel,payouts_published,match_number)
      VALUES
        (1,1,4,'5 Taka BR Solo',5,100,'2026-12-01T02:00:00Z',20,'upcoming',
         'template-room','template-password',TRUE,'BR rules','fixed',0,2,'[50,30,20]',TRUE,FALSE,50),
        (2,1,5,'10 Taka CS #2',10,200,'2026-12-02T02:00:00Z',10,'completed',
         'history-room','history-password',TRUE,'CS rules','entry_pool',5,3,'[60,40]',FALSE,TRUE,51),
        (3,1,6,'ROLLBACK_FAIL',30,300,'2026-12-03T02:00:00Z',8,'completed',
         'old-room','old-password',TRUE,'LW rules','fixed',0,1,'[100]',TRUE,TRUE,52);
      SELECT setval(pg_get_serial_sequence('matches','id'), (SELECT MAX(id) FROM matches));
      INSERT INTO users VALUES (1,'Test Player','test@example.invalid','hashed');
      INSERT INTO wallets VALUES (1,1234,567);
      INSERT INTO match_players VALUES (1,2,1,'Historical IGN','Historical Duo');
      INSERT INTO results VALUES (1,2,1,1,200,7);
      INSERT INTO transactions VALUES (1,1,'prize',200,'historical-prize','old payout');
    `);

    const db = {
      pool: scopedPool,
      one: async (sql, params = []) => (await scopedPool.query(placeholders(sql), params)).rows[0] || null,
      many: async (sql, params = []) => (await scopedPool.query(placeholders(sql), params)).rows,
      exec: async (sql, params = []) => scopedPool.query(placeholders(sql), params),
      transaction: async fn => {
        const client = await scopedPool.connect();
        try {
          await client.query('BEGIN');
          const tx = {
            one: async (sql, params = []) => (await client.query(placeholders(sql), params)).rows[0] || null,
            many: async (sql, params = []) => (await client.query(placeholders(sql), params)).rows,
            exec: async (sql, params = []) => client.query(placeholders(sql), params)
          };
          const value = await fn(tx);
          await client.query('COMMIT');
          return value;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      }
    };
    const snapshot = async table => (await scopedPool.query(`SELECT * FROM ${table} ORDER BY 1`)).rows;
    const protectedBefore = {};
    for (const table of ['users', 'wallets', 'match_players', 'results', 'transactions']) {
      protectedBefore[table] = await snapshot(table);
    }
    const originalMatches = await scopedPool.query('SELECT * FROM matches ORDER BY id');
    const originalRows = originalMatches.rows;

    const base = {
      MATCH_BATCH_ID: 'pg-integration-2026-12-28',
      MATCH_DATE: '2026-12-28',
      FIRST_MATCH_TIME: '08:00',
      MATCH_TEMPLATE_IDS: '2,2,2,2,1,1,1,1',
      MATCH_COUNT: '8',
      MATCH_INTERVAL_MINUTES: '30'
    };
    const preview = await createMatchesBatch(db, parseConfig({ ...base, MATCH_DRY_RUN: 'true' }));
    assert.deepEqual(preview.map(row => row.scheduledDhaka), [
      '2026-12-28 08:00', '2026-12-28 08:30', '2026-12-28 09:00', '2026-12-28 09:30',
      '2026-12-28 10:00', '2026-12-28 10:30', '2026-12-28 11:00', '2026-12-28 11:30'
    ]);
    assert.deepEqual(await snapshot('matches'), originalRows);
    assert.deepEqual(await snapshot('settings'), []);

    const created = await createMatchesBatch(db, parseConfig({ ...base, MATCH_DRY_RUN: 'false' }));
    assert.equal(created.length, 8);
    assert.ok(created.every(row => row.id !== null));
    assert.deepEqual(created.map(row => Number(row.entryFee)), [5, 5, 5, 5, 10, 10, 10, 10]);
    for (let index = 1; index < created.length; index++) {
      assert.equal(new Date(created[index].startsAt).getTime() - new Date(created[index - 1].startsAt).getTime(), 30 * 60_000);
    }

    const persisted = await scopedPool.query(
      'SELECT id,game_id,mode_id,entry_fee,prize_pool,starts_at,player_limit,status,room_id,room_password,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number FROM matches WHERE id=ANY($1::bigint[]) ORDER BY starts_at',
      [created.map(row => row.id)]
    );
    assert.equal(persisted.rows.length, 8);
    assert.deepEqual(persisted.rows.map(row => new Date(row.starts_at).toISOString()), created.map(row => new Date(row.startsAt).toISOString()));
    assert.ok(persisted.rows.every(row => row.status === 'upcoming' && row.room_id === null && row.room_password === null));
    assert.deepEqual(persisted.rows.slice(0, 4).map(row => [Number(row.entry_fee), row.rules, row.prize_mode]), Array(4).fill([5, 'BR rules', 'fixed']));
    assert.deepEqual(persisted.rows.slice(4).map(row => [Number(row.entry_fee), row.rules, row.prize_mode]), Array(4).fill([10, 'CS rules', 'entry_pool']));
    assert.deepEqual(await scopedPool.query('SELECT * FROM matches WHERE id<=3 ORDER BY id').then(result => result.rows), originalRows);

    for (const table of ['users', 'wallets', 'match_players', 'results', 'transactions']) {
      assert.deepEqual(await snapshot(table), protectedBefore[table], `${table} must remain unchanged`);
    }

    const matchCountBeforeDuplicate = Number((await scopedPool.query('SELECT COUNT(*) AS count FROM matches')).rows[0].count);
    await assert.rejects(createMatchesBatch(db, parseConfig({ ...base, MATCH_DRY_RUN: 'false' })), /Batch ID .* was already used/);
    assert.equal(Number((await scopedPool.query('SELECT COUNT(*) AS count FROM matches')).rows[0].count), matchCountBeforeDuplicate);
    const concurrentDuplicates = await Promise.allSettled([
      createMatchesBatch(db, parseConfig({ ...base, MATCH_DRY_RUN: 'false' })),
      createMatchesBatch(db, parseConfig({ ...base, MATCH_DRY_RUN: 'false' }))
    ]);
    assert.equal(concurrentDuplicates.filter(result => result.status === 'fulfilled').length, 0);
    assert.equal(concurrentDuplicates.filter(result => result.status === 'rejected').length, 2);
    assert.equal(Number((await scopedPool.query('SELECT COUNT(*) AS count FROM matches')).rows[0].count), matchCountBeforeDuplicate);
    await assert.rejects(createMatchesBatch(db, parseConfig({
      ...base,
      MATCH_BATCH_ID: 'pg-integration-overlap',
      MATCH_DRY_RUN: 'false'
    })), /Scheduled time already has a match/);

    await scopedPool.query(`
      CREATE FUNCTION reject_second_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.title = 'ROLLBACK_FAIL' AND NEW.match_number = 62 THEN
          RAISE EXCEPTION 'integration rollback trigger';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER match_insert_failure BEFORE INSERT ON matches
      FOR EACH ROW EXECUTE FUNCTION reject_second_insert();
    `);
    const countBeforeFailure = Number((await scopedPool.query('SELECT COUNT(*) AS count FROM matches')).rows[0].count);
    await assert.rejects(createMatchesBatch(db, parseConfig({
      ...base,
      MATCH_BATCH_ID: 'pg-integration-rollback',
      MATCH_TEMPLATE_IDS: '3,3',
      MATCH_COUNT: '2',
      MATCH_DATE: '2027-01-01',
      FIRST_MATCH_TIME: '12:00',
      MATCH_DRY_RUN: 'false'
    })), /integration rollback trigger/);
    assert.equal(Number((await scopedPool.query('SELECT COUNT(*) AS count FROM matches')).rows[0].count), countBeforeFailure);
    assert.equal(await db.one("SELECT value FROM settings WHERE key='github_match_batch_pg-integration-rollback'"), null);
  } finally {
    await scopedPool?.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});
