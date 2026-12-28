// Deletes only empty upcoming/live matches. Never deletes completed matches.
// Matches with players, results or referral earnings are retained for manual settlement.
const {Pool}=require('pg');
const apply=process.env.CONFIRM_DELETE_ACTIVE==='DELETE_EMPTY_ACTIVE';
async function main(){
 if(!process.env.DATABASE_URL) throw Error('DATABASE_URL missing');
 const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='require'?{rejectUnauthorized:false}:undefined});
 const c=await pool.connect();
 try {
  await c.query(apply?'BEGIN':'BEGIN READ ONLY');
  if(apply) await c.query('LOCK TABLE matches, match_players, results, referral_earnings IN SHARE ROW EXCLUSIVE MODE');
  const r=await c.query(`SELECT m.id,m.title,m.status,m.starts_at,
   (EXISTS(SELECT 1 FROM match_players p WHERE p.match_id=m.id) OR EXISTS(SELECT 1 FROM results r WHERE r.match_id=m.id) OR EXISTS(SELECT 1 FROM referral_earnings e WHERE e.match_id=m.id)) AS protected
   FROM matches m WHERE m.status IN ('upcoming','live') ORDER BY m.starts_at,m.id`);
  console.log(JSON.stringify(r.rows,null,2));
  const ids=r.rows.filter(x=>!x.protected).map(x=>x.id);
  console.log(`Eligible empty matches: ${ids.length}; protected: ${r.rows.length-ids.length}`);
  if(apply && ids.length){const d=await c.query("DELETE FROM matches WHERE id=ANY($1::bigint[]) AND status IN ('upcoming','live') RETURNING id",[ids]);console.log('Deleted IDs:',d.rows.map(x=>x.id).join(','));}
  await c.query(apply?'COMMIT':'ROLLBACK');
  if(!apply) console.log('Preview only; no changes.');
 } catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;} finally{c.release();await pool.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
