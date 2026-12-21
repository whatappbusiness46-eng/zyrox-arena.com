require('dotenv').config();
const db=require('./db');
(async()=>{
 try{
  await db.init();
  if((await db.one("SELECT value FROM settings WHERE key='auto_match_enabled'"))?.value==='false'){console.log('Auto match creation is OFF');return;}
  const today=(await db.one("SELECT (NOW() AT TIME ZONE 'Asia/Dhaka')::date::text AS day")).day;
  const done=await db.one("SELECT value FROM settings WHERE key='last_auto_match_date'");
  if(done?.value===today){console.log('Matches already generated for',today);return;}
  const pending=await db.one("SELECT COUNT(*)::int n FROM matches WHERE status IN ('upcoming','live')");
  if(pending.n){console.log('Existing upcoming/live matches remain; no new batch created');return;}
  const template=await db.one("SELECT * FROM matches ORDER BY id DESC LIMIT 1");
  if(!template){console.log('No template match found');return;}
  const next=(await db.one("SELECT COALESCE(MAX(match_number),0)+1 AS n FROM matches")).n;
  const timeParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(template.starts_at));
  const starts=await db.one("SELECT (?::date + ?::time) AT TIME ZONE 'Asia/Dhaka' AS starts_at",[today,timeParts]);
  await db.exec(`INSERT INTO matches(game_id,mode_id,title,entry_fee,prize_pool,starts_at,player_limit,status,rules,prize_mode,platform_fee_percent,kill_reward,prize_split_json,refund_on_cancel,match_number)
   VALUES(?,?,?,?,?,?,?,'upcoming',?,?,?,?,?,?,?)`,
   [template.game_id,template.mode_id,template.title,template.entry_fee,template.prize_pool,starts.starts_at,template.player_limit,template.rules,template.prize_mode,template.platform_fee_percent,template.kill_reward,template.prize_split_json,template.refund_on_cancel,next]);
  await db.exec("INSERT INTO settings(key,value) VALUES('last_auto_match_date',?) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[today]);
  console.log('Created match number',next,'for',today);
 }catch(e){console.error(e);process.exitCode=1;}finally{await db.pool.end();}
})();
