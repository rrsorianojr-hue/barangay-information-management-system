const test=require('node:test');
const assert=require('node:assert/strict');
const {config}=require('./sites');
const defaults=require('../lib/defaults');
test('fresh profiles preserve blank details and usable forms',()=>{
  for(const key of 'barangay municipality province secretary captain treasurer contact address hotline email office_hours officials logo_barangay logo_municipal'.split(' '))
    assert.equal(defaults.settings[key],'');
  assert.equal(defaults.hotlines.length,0);
  assert.ok(defaults.templates.length>=16 && defaults.kpTemplates.length>=8);
});
test('separate Compose projects, local app ports and distinct credentials',()=>{
  const a=config('alpha',3101), b=config('beta',3102);
  assert.notEqual(a.name,b.name);
  assert.equal(a.services.db.ports,undefined);
  assert.equal(a.networks.private.internal,true);
  assert.deepEqual(a.services.app.ports,['127.0.0.1:3101:3000']);
  for(const key of ['ADMIN_PASSWORD','SESSION_SECRET','DATABASE_URL'])
    assert.notEqual(a.services.app.environment[key],b.services.app.environment[key]);
  assert.equal(new URL(a.services.app.environment.DATABASE_URL).password,a.services.db.environment.APP_PASSWORD);
  assert.throws(()=>config('../alpha',3101));
  assert.throws(()=>config('alpha',80));
});
