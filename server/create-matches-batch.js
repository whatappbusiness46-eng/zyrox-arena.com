'use strict';
require('dotenv').config();
const db = require('./db');

function required(name) {
  const value = process.env[name];
  if (!value || !String(value).trim()) throw new Error(`${name} is required`);
  return String(value).trim();
}

function parseTemplateIds(raw) {
  const ids = raw.split(',').map(x => x.trim()).filter(Boolean);
  if (!ids.length || ids.some(x => !/^\d+$/.test(x))) {
    throw new Error('MATCH_TEMPLATE_IDS must be comma-separated numeric match IDs, e.g. 12,12,15,15');
  }
  return ids.map(Number);
}

function validateDateAndTime(date, time) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('MATCH_DATE must use YYYY-MM-DD');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('FIRST_MATCH_TIME must use 24-hour HH:MM');
}

(async () => {
  try {
    const batchId = required('MATCH_BATCH_ID');
    if (!/^[a-zA-Z0-9_-]{3,60}$/.test(batchId)) throw new Error('MATCH_BATCH_ID may contain only letters, numbers, _ and - (3-60 chars)');
    const date = required('MATCH_DATE');
    const firstTime = required('FIRST_MATCH_TIME');
    validateDateAndTime(date, firstTime);
    const templateIds = parseTemplateIds(required('MATCH_TEMPLATE_IDS'));
    const interval = Number(process.env.MATCH_INTERVAL_MINUTES || 30);
    if (!Number.isInteger(interval) || interval < 1 || interval > 1440) throw new Error('MATCH_INTERVAL_MINUTES must be an integer from 1 to 1440');
    const dryRun = String(process.env.MATCH_DRY_RUN || 'true').toLowerCase() !== 'false';

    await db.init();
    const preview = await db.transaction(async tx => {
      await tx.exec('SELECT pg_advisory_xact_lock(734928105)');
      const marker = `github_match_batch_${batchId}`;
      const already = await tx.one('SELECT value FROM settings WHERE key=?', [marker]);
      if (already) throw new Error(`Batch ${batchId} was already applied on ${already.value}; use a new batch ID only for a genuinely new batch.`);

      const maxRow = await tx.one('SELECT COALESCE(MAX(match_number),0)::bigint AS n FROM matches');
      let nextNumber = Number(maxRow.n || 0) + 1;
      const rows = [];
      for (let i = 0; i < templateIds.length; i++) {
        const template = await tx.one('SELECT * FROM matches WHERE id=?', [templateIds[i]]);
        if (!template) throw new Error(`Template match ${templateIds[i]} was not found`);
        const offset = i * interval;
        const slot = await tx.one(
          "SELECT ((?::date + ?::time) + (?::int * INTERVAL '1 minute')) AT TIME ZONE 'Asia/Dhaka' AS starts_at",
          [date, `${firstTime}:00`, offset]
        );
        const matchNumber = nextNumber++;
        const title = String(template.title || 'ZYROX ARENA Match').replace(/#\s*\d+/i, `#${String(matchNumber).padStart(2, '0')}`);
        rows.push({ template, startsAt: slot.starts_at, matchNumber, title });
      }

      if (!dryRun) {
        for (const row of rows) {
          await tx.exec(`INSERT INTO matches
            (game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number)
            VALUES (?,?,?,?,?,?,?,'upcoming',?,?,?,?,?,?,?)`,
          [row.template.game_id, row.template.mode_id, row.title, row.template.entry_fee,
            row.template.prize_pool, row.startsAt, row.template.player_limit, row.template.rules,
            row.template.prize_mode, row.template.platform_fee_percent, row.template.kill_reward,
            row.template.prize_split_json, row.template.refund_on_cancel, row.matchNumber]);
        }
        await tx.exec('INSERT INTO settings(key,value) VALUES(?,?)', [marker, new Date().toISOString()]);
      }
      return rows.map((r, i) => ({ sequence: i + 1, templateId: r.template.id, matchNumber: r.matchNumber, title: r.title, startsAt: r.startsAt, entryFee: r.template.entry_fee, modeId: r.template.mode_id }));
    });

    console.log(JSON.stringify({ ok: true, dryRun, timezone: 'Asia/Dhaka', date, intervalMinutes: interval, count: preview.length, matches: preview }, null, 2));
    if (dryRun) console.log('DRY RUN ONLY: no matches were inserted. Set MATCH_DRY_RUN=false to apply this batch.');
  } catch (err) {
    console.error(`MATCH BATCH FAILED: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await db.pool.end().catch(() => {});
  }
})();
