const fs = require('node:fs');
const path = require('node:path');
const base = require('../public/manifest.json');
function manifest(settings) {
  const name = settings.barangay || 'Barangay';
  return {...base,icons:[...[192,512].map(n=>({src:'/bims-'+n+'.png',type:'image/png',sizes:n+'x'+n,purpose:'any'})),...base.icons],id:'/app',start_url:'/app',name:'B.I.M.S. · '+name,short_name:'BIMS '+name,
    description:[name,settings.municipality,settings.province].filter(Boolean).join(', ')+' · Barangay services',
    shortcuts:[{name:'Field tools',url:'/offline-app'},{name:'Help',url:'/help'}]};
}
function native(req) {
  const host=req.get('host')?.toLowerCase().replace(/:443$/,'');
  if (!host || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) return null;
  const dir = path.join(__dirname,'..','native-builds',host);
  const legacy = host==='mandaug.onrender.com' && !fs.existsSync(dir);
  const folder = legacy ? path.join(__dirname,'..','public','downloads') : dir;
  try {
    const file=path.join(folder,legacy?'MandaugBIMS.apk':'BIMS.apk');
    const metadata=JSON.parse(fs.readFileSync(path.join(folder,'app-version.json'),'utf8'));
    if (!legacy && metadata.host!==host) return null;
    if (!/^\d+\.\d+\.\d+$/.test(metadata.version) || !fs.statSync(file).size) return null;
    return {file,version:metadata.version};
  } catch {return null;}
}
function mount(app,u) {
  app.get('/manifest.json',async(req,res)=>{
    res.set('Cache-Control','no-cache').type('application/manifest+json').send(JSON.stringify(manifest(await u.getSettings())));
  });
  app.get(['/downloads/BIMS.apk','/downloads/MandaugBIMS.apk','/downloads/app-version.json'],(req,res)=>{
    res.set('Cache-Control','no-store');
    const release=native(req);
    if (req.path.endsWith('.json')) return res.json({version:release?.version || null});
    if(!release) return res.redirect('/download-app');
    res.download(release.file,'BIMS.apk');
  });
}
module.exports={native,manifest,mount};
