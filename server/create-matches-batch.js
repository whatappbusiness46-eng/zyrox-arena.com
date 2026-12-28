'use strict';

const need = (env, name) => {
  const value = String(env[name] || '').trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
};

function validateDateTime(date, time) {
  const d = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
    throw new Error('MATCH_DATE must be a valid YYYY-MM-DD date');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('FIRST_MATCH_TIME must be HH:MM (24-hour)');
}

function parseConfig(env) {
  const batchId = need(env, 'MATCH_BATCH_ID');
  if (!/^[a-zA-Z0-9_-]{3,60}$/.test(batchId)) throw new Error('MATCH_BATCH_ID must be 3-60 letters, numbers, _ or -');

  const date = need(env, 'MATCH_DATE');
  const firstTime = need(env, 'FIRST_MATCH_TIME');
  validateDateTime(date, firstTime);

  const ids = need(env, 'MATCH_TEMPLATE_IDS').split(',').map(s => s.trim());
  if (!ids.length || ids.some(s => !/^[1-9]\d*$/.test(s) || !Number.isSafeInteger(Number(s)))) {
    throw new Error('MATCH_TEMPLATE_IDS must be comma-separated positive numeric IDs, e.g. 12,12,15,15');
  }
  const count = Number(need(env, 'MATCH_COUNT'));
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('MATCH_COUNT must be 1-500');
  if (count !== ids.length) throw new Error('MATCH_COUNT must equal the number of template IDs; repeat IDs for additional matches');

  const interval = Number(env.MATCH_INTERVAL_MINUTES || 30);
  if (!Number.isInteger(interval) || interval < 1 || interval > 1440) throw new Error('MATCH_INTERVAL_MINUTES must be 1-1440');

  const dryValue = String(env.MATCH_DRY_RUN ?? 'true').toLowerCase();
  if (!['true', '1', 'yes', 'false', '0', 'no'].includes(dryValue)) {
    throw new Error('MATCH_DRY_RUN must be true or false');
  }

  return { batchId, date, firstTime, templateIds: ids.map(Number), count, interval, dryRun: !['false', '0', 'no'].includes(dryValue) };
}

function sameInstant(left, right) {
  return new Date(left).getTime() === new Date(right).getTime();
}

function formatDhakaTime(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

async function createMatchesBatch(db, config) {
  return db.transaction(async tx => {
    if (config.dryRun) {
      await tx.exec('SET TRANSACTION READ ONLY');
    } else {
      await tx.exec('SELECT pg_advisory_xact_lock(734928105)');
      await tx.exec('LOCK TABLE matches IN SHARE ROW EXCLUSIVE MODE');
    }

    const marker = `github_match_batch_${config.batchId}`;
    if (await tx.one('SELECT value FROM settings WHERE key=?', [marker])) {
      throw new Error(`Batch ID ${config.batchId} was already used`);
    }

    const max = await tx.one('SELECT COALESCE(MAX(match_number),0) AS n FROM matches');
    const nextNumber = Number(max.n || 0) + 1;
    const templates = new Map();
    for (const id of new Set(config.templateIds)) {
      const template = await tx.one('SELECT * FROM matches WHERE id=?', [id]);
      if (!template) throw new Error(`Template match ID ${id} does not exist`);
      templates.set(id, template);
    }

    // Preserve template order within each fee; alternate pairs, never change prices.
    const groups = new Map([[5, []], [10, []]]);
    for (const id of config.templateIds) {
      const template = templates.get(id);
      const fee = Number(template.entry_fee);
      if (!groups.has(fee)) throw new Error(`Template ${id} has unsupported entry fee ${fee}; use 5 or 10`);
      groups.get(fee).push(template);
    }
    const selected = [];
    const used = new Map([[5, 0], [10, 0]]);
    for (let i = 0; i < config.count; i++) {
      const fee = [5, 5, 10, 10][i % 4];
      const index = used.get(fee);
      if (!groups.get(fee)[index]) throw new Error(`Not enough templates with entry fee ${fee} for the requested sequence`);
      selected.push(groups.get(fee)[index]);
      used.set(fee, index + 1);
    }

    const slots = await tx.many(
      `SELECT slot, ((?::date + ?::time) + (slot * ?::int * INTERVAL '1 minute'))
        AT TIME ZONE 'Asia/Dhaka' AS starts_at
       FROM generate_series(0, ?::int - 1) AS slots(slot) ORDER BY slot`,
      [config.date, `${config.firstTime}:00`, config.interval, config.count]
    );
    if (slots.length !== config.count) throw new Error('Unable to calculate every requested match time');
    for (let i = 1; i < slots.length; i++) {
      const elapsed = new Date(slots[i].starts_at).getTime() - new Date(slots[i - 1].starts_at).getTime();
      if (elapsed !== config.interval * 60_000) throw new Error(`Scheduled match ${i + 1} is not exactly ${config.interval} minutes after the previous match`);
    }

    const existing = await tx.many(
      'SELECT id, starts_at FROM matches WHERE starts_at=ANY(?::timestamptz[])',
      [slots.map(slot => slot.starts_at)]
    );
    if (existing.length) {
      throw new Error(`Scheduled time already has a match (ID ${existing[0].id} at ${new Date(existing[0].starts_at).toISOString()})`);
    }

    const plan = slots.map((slot, index) => ({
      template: selected[index],
      matchNumber: nextNumber + index,
      startsAt: slot.starts_at
    }));
    const created = [];

    if (!config.dryRun) {
      for (const item of plan) {
        const t = item.template;
        const title = String(t.title || 'ZYROX ARENA Match').replace(/#\s*\d+/i, `#${item.matchNumber}`);
        const inserted = await tx.one(`INSERT INTO matches
          (game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number)
          VALUES (?,?,?,?,?,?,?,'upcoming',?,?,?,?,?,?,?)
          RETURNING id, match_number, starts_at`,
          [t.game_id,t.mode_id,title,t.entry_fee,t.prize_pool,item.startsAt,t.player_limit,t.rules,t.prize_mode,t.platform_fee_percent,t.kill_reward,t.prize_split_json,t.refund_on_cancel,item.matchNumber]);
        if (!inserted || !sameInstant(inserted.starts_at, item.startsAt) || Number(inserted.match_number) !== item.matchNumber) {
          throw new Error(`Inserted match ${item.matchNumber} did not return the expected schedule`);
        }
        created.push({ id: inserted.id, matchNumber: inserted.match_number, startsAt: inserted.starts_at });
      }

      const verified = await tx.many(
        'SELECT id, starts_at FROM matches WHERE id=ANY(?::bigint[]) ORDER BY id',
        [created.map(match => match.id)]
      );
      if (verified.length !== created.length) throw new Error('Database verification did not find every inserted match ID');
      const verifiedById = new Map(verified.map(match => [String(match.id), match]));
      for (const match of created) {
        const row = verifiedById.get(String(match.id));
        if (!row || !sameInstant(row.starts_at, match.startsAt)) {
          throw new Error(`Database verification failed for match ID ${match.id}`);
        }
      }

      const markerResult = await tx.exec('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', [marker, new Date().toISOString()]);
      if (markerResult.rowCount !== 1) throw new Error(`Batch ID ${config.batchId} was already used`);
    }

    return plan.map((item, index) => ({
      sequence: index + 1,
      id: created[index]?.id ?? null,
      templateId: item.template.id,
      matchNumber: item.matchNumber,
      startsAt: item.startsAt,
      scheduledDhaka: formatDhakaTime(item.startsAt),
      gameId: item.template.game_id,
      entryFee: item.template.entry_fee,
      modeId: item.template.mode_id,
      prizePool: item.template.prize_pool,
      playerLimit: item.template.player_limit,
      rules: item.template.rules,
      prizeMode: item.template.prize_mode,
      platformFeePercent: item.template.platform_fee_percent,
      killReward: item.template.kill_reward,
      prizeSplitJson: item.template.prize_split_json,
      refundOnCancel: item.template.refund_on_cancel,
      title: item.template.title
    }));
  });
}

async function main() {
  let db;
  try {
    require('dotenv').config();
    const config = parseConfig(process.env);
    db = require('./db');
    const matches = await createMatchesBatch(db, config);
    console.log(JSON.stringify({
      ok: true,
      dryRun: config.dryRun,
      timezone: 'Asia/Dhaka',
      date: config.date,
      intervalMinutes: config.interval,
      count: matches.length,
      matches
    }, null, 2));
    if (config.dryRun) console.log('Preview only: no match records were inserted. Set MATCH_DRY_RUN=false to apply.');
  } catch (error) {
    console.error(`Match batch failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (db) await db.pool.end().catch(() => {});
  }
}

if (require.main === module) main();

module.exports = { parseConfig, validateDateTime, createMatchesBatch };
