const test=require('node:test');
const assert=require('node:assert/strict');
const {validate,claim}=require('./render-start');
test('reject missing password and custom search path',()=>{
 const env={ADMIN_PASSWORD:'x'.repeat(20),DATABASE_URL:'postgres://user:test@db.example/test?sslmode=require',BIMS_SITE_SECRET:'a',SESSION_SECRET:'b',HTTPS:'true',NODE_ENV:'production'};
 assert.equal(validate(env),'postgres://user:test@db.example/test');
 assert.throws(()=>validate({...env,ADMIN_PASSWORD:''}));
 assert.throws(()=>validate({...env,DATABASE_URL:env.DATABASE_URL+'&options=x'}));
});
test('mock first boot, restart and cross-site refusal',async()=>{
 let fingerprint, occupied=true;
 const client={async query(sql,args){
   if(sql.startsWith('SELECT current_schema')) return {rows:[{ns:'public',marker:!!fingerprint,occupied}]};
   if(sql.startsWith('INSERT')) fingerprint=args[0];
   if(sql.startsWith('SELECT fingerprint')) return {rows:[{fingerprint}]};
 }};
 await assert.rejects(claim(client,'a'),/fresh database/);
 occupied=false;
 await claim(client,'a');
 await claim(client,'a');
 await assert.rejects(claim(client,'b'),/different installation/);
});