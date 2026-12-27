'use strict';
require('dotenv').config();
const db = require('./db');

const need = name => {
  const value = String(process.env[name] || '').trim();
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

(async () => {
  try {
    const batchId = need('MATCH_BATCH_ID');
    if (!/^[a-zA-Z0-9_-]{3,60}$/.test(batchId)) throw new Error('MATCH_BATCH_ID must be 3-60 letters, numbers, _ or -');
    const date = need('MATCH_DATE');
    const firstTime = need('FIRST_MATCH_TIME');
    validateDateTime(date, firstTime);
    const ids = need('MATCH_TEMPLATE_IDS').split(',').map(s => s.trim());
    if (!ids.length || ids.some(s => !/^\d+$/.test(s))) throw new Error('MATCH_TEMPLATE_IDS must be comma-separated numeric IDs, e.g. 12,12,15,15');
    const interval = Number(process.env.MATCH_INTERVAL_MINUTES || 30);
    if (!Number.isInteger(interval) || interval < 1 || interval > 1440) throw new Error('MATCH_INTERVAL_MINUTES must be 1-1440');
    const dryRun = !['false', '0', 'no'].includes(String(process.env.MATCH_DRY_RUN || 'true').toLowerCase());

    await db.init();
    const result = await db.transaction(async tx => {
      await tx.exec('SELECT pg_advisory_xact_lock(734928105)');
      const marker = `github_match_batch_${batchId}`;
      if (await tx.one('SELECT value FROM settings WHERE key=?', [marker])) throw new Error(`Batch ID ${batchId} was already used`);
      const max = await tx.one('SELECT COALESCE(MAX(match_number),0) AS n FROM matches');
      let nextNumber = Number(max.n || 0) + 1;
      const planned = [];
      for (let i = 0; i < ids.length; i++) {
        const template = await tx.one('SELECT * FROM matches WHERE id=?', [Number(ids[i])]);
        if (!template) throw new Error(`Template match ID ${ids[i]} does not exist`);
        const start = await tx.one("SELECT ((?::date + ?::time) + (?::int * INTERVAL '1 minute')) AT TIME ZONE 'Asia/Dhaka' AS starts_at", [date, `${firstTime}:00`, i * interval]);
        const number = nextNumber++;
        planned.push({ template, matchNumber: number, startsAt: start.starts_at });
      }
      if (!dryRun) {
        for (const item of planned) {
          const t = item.template;
          const title = String(t.title || 'ZYROX ARENA Match').replace(/#\s*\d+/i, `#${item.matchNumber}`);
          await tx.exec(`INSERT INTO matches
            (game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number)
            VALUES (?,?,?,?,?,?,?,'upcoming',?,?,?,?,?,?,?)`,
            [t.game_id,t.mode_id,title,t.entry_fee,t.prize_pool,item.startsAt,t.player_limit,t.rules,t.prize_mode,t.platform_fee_percent,t.kill_reward,t.prize_split_json,t.refund_on_cancel,item.matchNumber]);
        }
        await tx.exec('INSERT INTO settings(key,value) VALUES(?,?)', [marker, new Date().toISOString()]);
      }
      return planned.map((x, i) => ({ sequence: i + 1, templateId: x.template.id, matchNumber: x.matchNumber, startsAt: x.startsAt, entryFee: x.template.entry_fee, modeId: x.template.mode_id, title: x.template.title }));
    });
    console.log(JSON.stringify({ ok: true, dryRun, timezone: 'Asia/Dhaka', date, intervalMinutes: interval, count: result.length, matches: result }, null, 2));
    if (dryRun) console.log('Preview only: no matches were inserted. Set MATCH_DRY_RUN=false to apply.');
  } catch (error) {
    console.error(`Match batch failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await db.pool.end().catch(() => {});
  }
})();
