// Configure a trusted, single-origin native build. Never send the bridge to arbitrary QR destinations.
const fs = require('node:fs');
const path = require('node:path');
function configure(origin, label, root=__dirname) {
  const site = new URL(origin);
  if(site.protocol!=='https:' || site.origin!==origin || site.port || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(site.hostname))
    throw Error('Provide the exact HTTPS origin without a trailing slash.');
  if(!/^[\p{L}\p{N} .-]{1,48}$/u.test(label||'') || !label.trim()) throw Error('Provide the barangay name.');
  const read = p=>fs.readFileSync(path.join(root,p),'utf8');
  const write = (p,value)=>fs.writeFileSync(path.join(root,p),value);
  const cfg=JSON.parse(read('capacitor.config.json'));
  const old=new URL(cfg.server.url).origin;
  const id=site.hostname==='mandaug.onrender.com'?'ph.mandaug.bims':'ph.bims.site.'+site.hostname.split('.').map(s=>'b'+s.replaceAll('-','_')).join('.');
  const name='BIMS '+label.trim();
  for (const file of ['www/index.html','www/offline.html']) {
    write(file,read(file).replaceAll(old,origin).replace(/<title>.*?<\/title>/,'<title>'+name+'</title>'));
  }
  const res='android/app/src/main/res/values/strings.xml';
  write(res,read(res).replace(/(name="(?:app_name|title_activity_main)">)[^<]*/g,'$1'+name)
    .replace(/(name="(?:package_name|custom_url_scheme)">)[^<]*/g,'$1'+id));
  const gradle='android/app/build.gradle';
  write(gradle,read(gradle).replace(/applicationId "[^"]+"/,'applicationId "'+id+'"'));
  cfg.appName=name;
  cfg.appId=id;
  cfg.server.url=origin+'/app';
  cfg.server.allowNavigation=[site.hostname];
  cfg.android.appendUserAgent='BIMSApp/1.0';
  write('capacitor.config.json',JSON.stringify(cfg,null,2)+'\n');
  return cfg;
}
if (require.main===module) configure(process.argv[2],process.argv[3]);
module.exports=configure;
