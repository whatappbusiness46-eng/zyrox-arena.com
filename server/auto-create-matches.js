'use strict';
// Scheduled replenishment. No schema initialization or updates to existing matches.
async function autoCreate(db) {
  return db.transaction(async tx => {
    await tx.exec('SELECT pg_advisory_xact_lock(734928105)');
    await tx.exec('LOCK TABLE matches IN SHARE ROW EXCLUSIVE MODE');
    const enabled = await tx.one("SELECT value FROM settings WHERE key='auto_match_enabled'");
    if (enabled?.value !== 'true') return { skipped: 'disabled' };
    const pending = await tx.one("SELECT COUNT(*)::int n FROM matches WHERE status IN ('upcoming','live')");
    if (pending.n) return { skipped: 'upcoming or live matches remain' };
    // Reuse the most recent scheduled day as a template, including free matches.
    const templates = await tx.many(`SELECT * FROM matches WHERE
      (starts_at AT TIME ZONE 'Asia/Dhaka')::date =
      (SELECT MAX((starts_at AT TIME ZONE 'Asia/Dhaka')::date) FROM matches)
      ORDER BY starts_at, id`);
    if (!templates.length) return { skipped: 'no templates' };
    const day = await tx.one(`SELECT ((NOW() AT TIME ZONE 'Asia/Dhaka')::date + 1)::text AS day`);
    const marker = 'auto_match_batch_' + day.day;
    if (await tx.one('SELECT value FROM settings WHERE key=?', [marker])) return { skipped: 'already created for target day' };
    const max = await tx.one('SELECT COALESCE(MAX(match_number),0) n FROM matches');
    // Next day at 08:00 Dhaka; each template retains its price and prize settings.
    const slots = await tx.many(`SELECT i, ((?::date + TIME '08:00') + i * INTERVAL '30 minutes') AT TIME ZONE 'Asia/Dhaka' AS starts_at FROM generate_series(0, ?::int - 1) AS s(i) ORDER BY i`, [day.day, templates.length]);
    if (slots.length !== templates.length) throw new Error('Slot calculation failed');
    const occupied = await tx.one('SELECT id FROM matches WHERE starts_at=ANY(?::timestamptz[]) LIMIT 1', [slots.map(s => s.starts_at)]);
    if (occupied) throw new Error('Occupied time slot; no matches created');
    const created = [];
    for (let i=0; i<templates.length; i++) {
      const t=templates[i], number=Number(max.n)+i+1;
      const title=String(t.title).replace(/#\s*\d+/i, '#'+number);
      const row=await tx.one(`INSERT INTO matches (game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number)
        VALUES(?,?,?,?,?,?,?,'upcoming',?,?,?,?,?,?,?) RETURNING id, starts_at`,
        [t.game_id,t.mode_id,title,t.entry_fee,t.prize_pool,slots[i].starts_at,t.player_limit,t.rules,t.prize_mode,t.platform_fee_percent,t.kill_reward,t.prize_split_json,t.refund_on_cancel,number]);
      if (!row || new Date(row.starts_at).getTime() !== new Date(slots[i].starts_at).getTime()) throw new Error('Inserted timestamp mismatch');
      created.push(row.id);
    }
    await tx.exec('INSERT INTO settings(key,value) VALUES(?,?)', [marker, JSON.stringify(created)]);
    return { day: day.day, created };
  });
}
if (require.main === module) {
  require('dotenv').config();
  const db=require('./db');
  autoCreate(db).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.pool.end());
}
module.exports={autoCreate};
