const {createHash}=require('node:crypto');

function validate(env) {
  if (!env.ADMIN_PASSWORD?.trim() || env.ADMIN_PASSWORD.trim().length < 16 ||
      Buffer.byteLength(env.ADMIN_PASSWORD)>72)
    throw Error('Choose an admin password of at least 16 characters and at most 72 bytes.');
  if (!env.BIMS_SITE_SECRET || !env.SESSION_SECRET || env.HTTPS!=='true' || env.NODE_ENV!=='production')
    throw Error('Incomplete Render configuration.');
  let url;
  try { url=new URL(env.DATABASE_URL); } catch { throw Error('Invalid DATABASE_URL.'); }
  if (!['postgresql:','postgres:'].includes(url.protocol) || !url.hostname || !url.password ||
      [...url.searchParams.keys()].some(k=>!['sslmode','channel_binding'].includes(k)))
    throw Error('Use a PostgreSQL URI with credentials and no custom search path.');
  url.search='';
  return url.href;
}

async function claim(client,secret) {
  const fingerprint=createHash('sha256').update(secret).digest('hex');
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(47201832)');
    const {rows:[state]}=await client.query(`SELECT current_schema() AS ns,
      to_regclass('public.bims_site_owner') AS marker,
      EXISTS (SELECT FROM pg_tables WHERE schemaname='public') AS occupied`);
    if(state.ns!=='public') throw Error('Expected the public schema.');
    if(!state.marker){
      if(state.occupied) throw Error('Use a fresh database with an empty public schema.');
      await client.query('CREATE TABLE public.bims_site_owner (id boolean PRIMARY KEY CHECK(id), fingerprint text NOT NULL)');
      await client.query('INSERT INTO public.bims_site_owner VALUES(true,$1)',[fingerprint]);
    } else {
      const result=await client.query('SELECT fingerprint FROM public.bims_site_owner WHERE id=true');
      if(result.rows[0]?.fingerprint!==fingerprint) throw Error('Database belongs to a different installation.');
    }
    await client.query('COMMIT');
  } catch(e){await client.query('ROLLBACK');throw e;}
}

async function start(){
  const connectionString=validate(process.env);
  const client=new (require('pg').Client)({connectionString,ssl:require('./database-tls')(new URL(connectionString).hostname),connectionTimeoutMillis:20000});
  await client.connect();
  try {await claim(client,process.env.BIMS_SITE_SECRET);} finally {await client.end();}
  process.env.DATABASE_URL=connectionString;
  process.env.BIMS_RENDER_TLS='verify';
  require('../server');
}
if(require.main===module) start().catch(e=>{
  console.error('BIMS startup stopped.',e.code || (e.message.startsWith('Database belongs') || e.message.startsWith('Use a fresh') || e.message.startsWith('Choose an admin') ? e.message : 'Check database URI, TLS certificate and environment.'));
  process.exitCode=1;
});
module.exports={claim,validate};
