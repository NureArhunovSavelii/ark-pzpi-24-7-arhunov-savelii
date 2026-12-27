import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {DataSource} from 'typeorm';

const [run,action]=process.argv.slice(2);
if(!/^[a-z][a-z0-9]{0,20}$/.test(run)) throw Error('Use lowercase run name');
const dir=path.resolve('.lab','lab2-'+run);
const data=path.join(dir,'data');
const config=path.join(dir,'profile.json');
const bin=path.resolve('node_modules/@embedded-postgres/windows-x64/native/bin');
const secret=()=>randomBytes(32).toString('hex');
const tool=(name,args)=>execFileSync(path.join(bin,name+'.exe'),args,{stdio:'inherit',windowsHide:true});
async function free(port=0){
  const server=net.createServer();
  await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));
  const result=server.address().port;
  server.close();
  return result;
}
if(!['Verify','Prepare','Start','Stop','Test','Status','Show'].includes(action)) throw Error('Invalid action');
if(action==='Verify'){
 const test='test'+randomBytes(5).toString('hex');
 for(const step of ['Prepare','Test']) execFileSync(process.execPath,['scripts/stand.mjs',test,step],{stdio:'inherit'});
 process.exit(0);
}
const fresh=action==='Prepare';
if(fresh){
  fs.mkdirSync('.lab',{recursive:true});
  fs.mkdirSync(dir);
  const profile={dir,run,port:await free(),api:await free(),password:secret(),jwt:secret(),demo:secret()};
  if(profile.port===profile.api) throw Error('Port conflict');
  fs.writeFileSync(config,JSON.stringify(profile),{flag:'wx'});
  const pw=path.join(dir,'init.key');
  fs.writeFileSync(pw,profile.password,{flag:'wx'});
  tool('initdb',['-D',data,'-U','hc_owner','-A','scram-sha-256','--pwfile='+pw,'-E','UTF8','--locale=C']);
}
const cfg=JSON.parse(fs.readFileSync(config));
if(cfg.dir!==dir || cfg.run!==run || !fs.existsSync(path.join(data,'PG_VERSION'))) throw Error('Unknown cluster');
const base='http://127.0.0.1:'+cfg.api;
const database='hc2_'+run;
Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:String(cfg.port),DB_USERNAME:'hc_owner',
 DB_PASSWORD:cfg.password,DB_NAME:database,DB_SYNC:'false',PORT:String(cfg.api),JWT_SECRET:cfg.jwt,
 DEMO_PASSWORD:cfg.demo,API_BASE:base+'/api',HC_RUN:run,HC_SHOW:action==='Show'?'yes':'no'});
const ctl=(...args)=>tool('pg_ctl',['-D',data,'-w',...args]);
const cmd=file=>execFileSync(process.execPath,[file],{stdio:'inherit'});
async function connect(db){
 const c=new pg.Client({host:'127.0.0.1',port:cfg.port,user:'hc_owner',password:cfg.password,database:db});
 await c.connect();
 const {rows:[row]}=await c.query("select current_database() db,current_user usr,current_setting('data_directory') folder,version() v");
 if(row.db!==db || row.usr!=='hc_owner'||path.resolve(row.folder)!==data || !row.v.includes('PostgreSQL 16.')) throw Error('Wrong server');
 return c;
}
async function initialize(){
 const root=await connect('postgres');
 await root.query('CREATE DATABASE '+database);
 await root.end();
 const c=await connect(database);
 const empty=await c.query("select * from pg_tables where schemaname='public'");
 if(empty.rowCount) throw Error('Expected empty database');
 console.log('Verified new empty database',database);
 await c.query('COMMENT ON DATABASE '+database+" IS 'hc2:"+run+"'");
 await c.end();
 const {dbOptions}=await import('../dist/src/db.js');
 const db=await new DataSource(dbOptions).initialize();
 try {
  const file='scripts/001-schema.sql';
  if(!fs.existsSync(file)) throw Error('Missing schema');
  await db.transaction(manager=>manager.query(fs.readFileSync(file,'utf8')));
 } finally {await db.destroy();}
 cmd('dist/scripts/seed.js');
}
const serving=['Start','Test'].includes(action);
const owner=serving||fresh;
if(owner){
 await free(cfg.port);
 await free(cfg.api);
 ctl('-l',path.join(dir,'postgres.log'),'-o','-h 127.0.0.1 -p '+cfg.port,'start');
}
let child;
try {
 if(fresh) await initialize();
 const c=await connect(database);
 const marker=await c.query("select shobj_description(oid,'pg_database') label from pg_database where datname=current_database()");
 if(marker.rows[0].label!=='hc2:'+run) throw Error('Wrong profile');
 if(serving){
  child=spawn(process.execPath,['dist/src/main.js'],{stdio:['ignore','ignore','inherit']});
  let ready=false;
  for(let i=0;i<100 && !ready;i++){
   await delay(200);
   if(child.exitCode!==null) throw Error('API failed');
   ready=await fetch(base+'/docs-json').then(r=>r.ok).catch(()=>false);
  }
  if(!ready) throw Error('Timeout');
 }
 console.log(database,base+'/docs');
 if(action==='Start'){
  let stop=false;
  process.on('SIGINT',()=>{stop=true});
  const signal=path.join(dir,'stop');
  while(!stop && child.exitCode===null && !fs.existsSync(signal)) await delay(500);
  if(fs.existsSync(signal)) fs.renameSync(signal,signal+Date.now());
 } else if(action==='Stop') fs.writeFileSync(path.join(dir,'stop'),'stop');
 else if(['Test','Show'].includes(action)) cmd('scripts/smoke.mjs');
 else if(!fresh && action!=='Status') throw Error('Invalid action');
 if(action!=='Stop'){
  const rows=(await c.query(fs.readFileSync('scripts/check.sql','utf8'))).rows;
  console.table(rows.map(({type,temperatureC,status,visit,tasks})=>({type,temperatureC,status,visit,tasks})));
  for(const row of rows.filter(r=>r.request)) console.log(row.externalId,'=>',row.request);
  const schema=await c.query("select table_name,column_name,data_type,is_nullable from information_schema.columns where table_schema='public' order by table_name,ordinal_position");
  const keys=await c.query("select conrelid::regclass as relation,pg_get_constraintdef(oid) as rule from pg_constraint where connamespace='public'::regnamespace");
  const indexes=await c.query("select indexdef from pg_indexes where schemaname='public'");
  console.log('Tables',new Set(schema.rows.map(r=>r.table_name)).size,'constraints',keys.rowCount,'indexes',indexes.rowCount);
  if(action==='Test'){
    fs.writeFileSync('docs/schema.json',JSON.stringify({columns:schema.rows,keys:keys.rows,indexes:indexes.rows},null,2));
    if(!rows.some(r=>r.status==='completed' && r.visit==='confirmed' && r.tasks==='2')) throw Error('SQL mismatch');
  }
 }
 await c.end();
} finally {
 if(child && child.exitCode===null) child.kill();
 if(owner) ctl('stop','-m','fast');
}
