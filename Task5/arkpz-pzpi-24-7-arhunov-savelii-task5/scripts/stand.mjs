import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import https from 'node:https';
import {DataSource} from 'typeorm';
import {makeCertificates, certificateInfo} from './certificates.mjs';

const [run,action,sourceRun]=process.argv.slice(2);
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
if(!['Verify','Prepare','EmptyPrepare','Backup','RestoreNew','Start','StartTLS','Stop','Test','Lab3Test','Lab3TestTLS','Lab3ShowTLS','IoTTestTLS','IoTUserTestTLS','Lab5TestTLS','CertInfo','RotateCert','Status','Show'].includes(action)) throw Error('Invalid action');
if(action==='Verify'){
 const test='test'+randomBytes(5).toString('hex');
 for(const step of ['Prepare','Test']) execFileSync(process.execPath,['scripts/stand.mjs',test,step],{stdio:'inherit'});
 process.exit(0);
}
const fresh=['Prepare','EmptyPrepare'].includes(action);
if(fresh){
  fs.mkdirSync('.lab',{recursive:true});
  fs.mkdirSync(dir);
  const profile={dir,run,port:await free(),api:await free(),password:secret(),jwt:secret(),demo:secret()};
  if(profile.port===profile.api) throw Error('Port conflict');
  fs.writeFileSync(config,JSON.stringify(profile),{flag:'wx'});
  const pw=path.join(dir,'init.key');
  fs.writeFileSync(pw,profile.password,{flag:'wx'});
  tool('initdb',['-D',data,'-U','hc_owner','-A','scram-sha-256','--pwfile='+pw,'-E','UTF8','--locale=C']);
  makeCertificates(dir,true);
}
const cfg=JSON.parse(fs.readFileSync(config));
if(cfg.dir!==dir || cfg.run!==run || !fs.existsSync(path.join(data,'PG_VERSION'))) throw Error('Unknown cluster');
if(action==='CertInfo'){console.log(certificateInfo(dir));process.exit(0);}
if(action==='RotateCert'){await free(cfg.api);makeCertificates(dir,false);console.log(certificateInfo(dir));process.exit(0);}
const useTls=['StartTLS','Lab3TestTLS','Lab3ShowTLS','IoTTestTLS','IoTUserTestTLS','Lab5TestTLS'].includes(action);
const base=(useTls?'https':'http')+'://127.0.0.1:'+cfg.api;
const database='hc2_'+run;
Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:String(cfg.port),DB_USERNAME:'hc_owner',
 DB_PASSWORD:cfg.password,DB_NAME:database,DB_SYNC:'false',PORT:String(cfg.api),JWT_SECRET:cfg.jwt,
 DEMO_PASSWORD:cfg.demo,API_BASE:base+'/api',HC_RUN:run,HC_SHOW:['Show','Lab3ShowTLS'].includes(action)?'yes':'no'});
if(useTls) Object.assign(process.env,{ HC_TLS_CERT:path.join(dir,'server.pem'), HC_TLS_KEY:path.join(dir,'server-key.pem'), NODE_EXTRA_CA_CERTS:path.join(dir,'ca.pem') });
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
 if(action==='EmptyPrepare') return;
 const {dbOptions}=await import('../dist/src/db.js');
 const db=await new DataSource(dbOptions).initialize();
 try {
  const file='scripts/001-schema.sql';
  if(!fs.existsSync(file)) throw Error('Missing schema');
  await db.transaction(manager=>manager.query(fs.readFileSync(file,'utf8')));
  await db.transaction(manager=>manager.query(fs.readFileSync('scripts/002-lab3.sql','utf8')));
 } finally {await db.destroy();}
 cmd('dist/scripts/seed.js');
}
const serving=['Start','StartTLS','Test','Lab3Test','Lab3TestTLS','Lab3ShowTLS','IoTTestTLS','IoTUserTestTLS','Lab5TestTLS'].includes(action);
const owner=serving||fresh||action==='Backup'||action==='RestoreNew';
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
 if(action==='Backup'){
  const file=path.join(dir, 'backup.dump');
  if(fs.existsSync(file)) throw Error('Backup already exists');
  const exe='C:/Program Files/PostgreSQL/18/bin/pg_dump.exe';
  execFileSync(exe, ['--host=127.0.0.1','--port='+cfg.port,'--username=hc_owner','--format=custom','--no-owner','--no-acl','--file='+file,database], {stdio:'inherit',env:{...process.env,PGPASSWORD:cfg.password}});
  console.log('Backup saved in the selected private profile');
 }
 if(action==='RestoreNew'){
  if(!/^[a-z][a-z0-9]{0,20}$/.test(sourceRun ?? '') || sourceRun===run) throw Error('Specify another source profile');
  const count=await c.query("SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname='public'");
  if(count.rows[0].n!==0) throw Error('Target is not empty');
  const file=path.resolve('.lab','lab2-'+sourceRun,'backup.dump');
  if(!fs.existsSync(file)) throw Error('Backup not found');
  const sourceDir=path.resolve('.lab','lab2-'+sourceRun);
  const sourceProfile=JSON.parse(fs.readFileSync(path.join(sourceDir,'profile.json')));
  if(sourceProfile.dir!==sourceDir || sourceProfile.run!==sourceRun) throw Error('Wrong source profile');
  const exe='C:/Program Files/PostgreSQL/18/bin/pg_restore.exe';
  const dump=execFileSync(exe, ['--no-owner','--no-acl','--file=-',file], {maxBuffer:100*1024*1024}).toString('utf8');
  const sql=dump.replace(/^SET transaction_timeout = 0;\r?\n/m, '');
  execFileSync('C:/Program Files/PostgreSQL/18/bin/psql.exe', ['--host=127.0.0.1','--port='+cfg.port,'--username=hc_owner','--dbname='+database,'--set=ON_ERROR_STOP=1','--single-transaction','--quiet'], {input:sql,stdio:['pipe','inherit','inherit'],maxBuffer:100*1024*1024,env:{...process.env,PGPASSWORD:cfg.password}});
  cfg.demo=sourceProfile.demo;
  const newConfig=config+'.new';
  fs.writeFileSync(newConfig,JSON.stringify(cfg),{flag:'wx'});
  fs.renameSync(newConfig,config);
  console.log('Restored to new empty profile', run);
 }
 if(serving){
  child=spawn(process.execPath,['dist/src/main.js'],{stdio:['ignore','ignore','inherit']});
  let ready=false;
  for(let i=0;i<100 && !ready;i++){
   await delay(200);
   if(child.exitCode!==null) throw Error('API failed');
   ready=useTls ? await new Promise(resolve => {
    const request=https.get(base+'/docs-json',{ca:fs.readFileSync(path.join(dir,'ca.pem'))},response=>{response.resume();resolve(response.statusCode===200)});
    request.on('error',()=>resolve(false));
   }) : await fetch(base+'/docs-json').then(r=>r.ok).catch(()=>false);
  }
  if(!ready) throw Error('Timeout');
 }
 console.log(database,base+'/docs');
 if(['Start','StartTLS'].includes(action)){
  let stop=false;
  process.on('SIGINT',()=>{stop=true});
  const signal=path.join(dir,'stop');
  while(!stop && child.exitCode===null && !fs.existsSync(signal)) await delay(500);
  if(fs.existsSync(signal)) fs.renameSync(signal,signal+Date.now());
 } else if(action==='Stop') fs.writeFileSync(path.join(dir,'stop'),'stop');
 else if(['Test','Show'].includes(action)) cmd('scripts/smoke.mjs');
 else if(['Lab3Test','Lab3TestTLS','Lab3ShowTLS'].includes(action)) cmd('scripts/lab3-test.mjs');
 else if(action==='IoTTestTLS') cmd('scripts/iot-test.mjs');
 else if(action==='IoTUserTestTLS') cmd('scripts/iot-user-test.mjs');
 else if(action==='Lab5TestTLS') cmd('scripts/lab5-test.mjs');
 else if(!fresh && !['Status','Backup','RestoreNew'].includes(action)) throw Error('Invalid action');
 if(!['Stop','EmptyPrepare'].includes(action)){
  const rows=(await c.query(fs.readFileSync('scripts/check.sql','utf8'))).rows;
  console.table(rows.map(({type,temperatureC,status,visit,tasks})=>({type,temperatureC,status,visit,tasks})));
  for(const row of rows.filter(r=>r.request)) console.log(row.externalId,'=>',row.request);
  const schema=await c.query("select table_name,column_name,data_type,is_nullable from information_schema.columns where table_schema='public' order by table_name,ordinal_position");
  const keys=await c.query("select conrelid::regclass as relation,pg_get_constraintdef(oid) as rule from pg_constraint where connamespace='public'::regnamespace");
  const indexes=await c.query("select indexdef from pg_indexes where schemaname='public'");
  console.log('Tables',new Set(schema.rows.map(r=>r.table_name)).size,'constraints',keys.rowCount,'indexes',indexes.rowCount);
  const totals=await c.query('SELECT (SELECT "summaryDays" FROM lab_settings WHERE id=1) AS days, (SELECT count(*)::int FROM visits WHERE status=\'confirmed\') AS confirmed, (SELECT count(*)::int FROM visit_tasks) AS tasks, (SELECT count(*)::int FROM visit_tasks WHERE done) AS done, (SELECT count(*)::int FROM journal_entries) AS journal');
  console.log('Summary for comparison', totals.rows[0]);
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
