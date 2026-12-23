// Run as the trusted server operator. Provision outside the source tree.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const home = path.resolve(process.env.BIMS_HOME || path.join(require('node:os').homedir(), '.bims-sites'));
const secret = () => crypto.randomBytes(32).toString('hex');

function config(id, port) {
  if (!/^[a-z][a-z0-9]{0,23}$/.test(id) || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('Use a lowercase site ID and port 1024–65535');
  const pw = secret();
  return {
    name: 'bims-'+id,
    services: {
      db: {
        networks:['private'],image: 'postgres:16-alpine', restart:'unless-stopped',
        environment: {POSTGRES_DB:'bims', POSTGRES_PASSWORD:secret(), APP_PASSWORD:pw},
        volumes: ['records:/var/lib/postgresql/data','./init.sh:/docker-entrypoint-initdb.d/init.sh:ro'],
        healthcheck: {test:['CMD','pg_isready','-h','127.0.0.1','-U','postgres','-d','bims'],interval:'5s',timeout:'4s',retries:20}
      },
      app: {
        networks:["private","default"],build:{context:root,dockerfile:'deploy/Dockerfile'},
        restart:'unless-stopped',depends_on:{db:{condition:'service_healthy'}},
        ports:['127.0.0.1:'+port+':3000'],
        environment:{NODE_ENV:'production', HTTPS:'true', PORT:'3000',
          DATABASE_URL:'postgresql://bims:'+pw+'@db:5432/bims',
          SESSION_SECRET:secret(),ADMIN_PASSWORD:secret(),BIMS_ISOLATED:'1'}
      }
    },networks:{private:{internal:true},default:{}},volumes:{records:{}}
  };
}

function main([action,id='',value]) {
  if (home===root || home.startsWith(root+path.sep)) throw Error('Store secrets outside the repository');
  fs.mkdirSync(home,{recursive:true,mode:0o700});
  const sites = fs.readdirSync(home).filter(x=>/^[a-z][a-z0-9]{0,23}$/.test(x));
  if(action==='list') return console.log(sites.join('\n'));
  if(!/^[a-z][a-z0-9]{0,23}$/.test(id)) throw Error('Invalid site ID');
  const dir = path.join(home,id);
  const file = path.join(dir,'compose.json');
  if(action==='create'){
    const c = config(id,Number(value));
    for(const site of sites){
      const other=JSON.parse(fs.readFileSync(path.join(home,site,'compose.json')));
      if(other.services.app.ports[0]===c.services.app.ports[0]) throw Error('Port already assigned');
    }
    fs.mkdirSync(dir,{mode:0o700});
    fs.writeFileSync(file,JSON.stringify(c,null,2),{mode:0o600,flag:'wx'});
    fs.writeFileSync(path.join(dir,'init.sh'),`#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 -U postgres -d bims -v pw="$APP_PASSWORD" <<'SQL'
CREATE ROLE bims LOGIN PASSWORD :'pw';
GRANT CREATE, USAGE ON SCHEMA public TO bims;
SQL
`,{mode:0o755,flag:'wx'});
    return console.log('Prepared '+id+' in '+dir);
  }
  const commands={start:['up','-d','--build'],stop:['stop'],status:['ps']};
  if(!Object.hasOwn(commands,action)||!sites.includes(id)) throw Error('Unknown command or site');
  execFileSync('docker',['compose','-p','bims-'+id,'-f',file,...commands[action]],{stdio:'inherit'});
}
if(require.main===module) main(process.argv.slice(2));
module.exports={config};
