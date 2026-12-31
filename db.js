import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

export const local = join(import.meta.dirname, '.local')
const data = join(local, 'data')
const file = join(local, 'credentials.json')
const bin = join(import.meta.dirname, 'node_modules/@embedded-postgres/windows-x64/native/bin')
const port = 55432
const roles = ['lab_admin','lab_app','lab_worker']
if (process.env.NODE_ENV === 'production') throw Error('仅供本机模拟环境使用')
function call(exe, args, status = false) {
  // On Windows the server inherits pg_ctl's handles. A pipe would stay open after startup.
  const r = spawnSync(exe, args, {windowsHide:true, encoding:'utf8', timeout:60000,
    stdio:args.at(-1)==='start' ? 'ignore':'pipe'})
  if (r.error) throw r.error
  if (r.status && !(status && r.status === 3)) throw Error(r.stderr || r.stdout || exe + ' failed')
  return r
}
function ctl(dir, ...args) {
  return call(join(bin,'pg_ctl.exe'), ['-D',dir,...args],args[0] === 'status')
}
export function running(dir=data) {
  return existsSync(join(dir,'PG_VERSION')) && ctl(dir,'status').status === 0
}
export function options(user='lab_app',database='superagent_lab',dbPort=port) {
  const password=JSON.parse(readFileSync(file,'utf8'))[user]
  if(!password || !roles.includes(user)) throw Error('未初始化本地账号')
  return {host:'127.0.0.1',port:dbPort,user,password,database,ssl:false,connectionTimeoutMillis:4000}
}
export async function admin(database, fn, dbPort=port) {
  const c = new pg.Client(options('lab_admin',database,dbPort))
  await c.connect()
  try { return await fn(c) } finally { await c.end() }
}
function init() {
  if(!existsSync(file)) {
    if(existsSync(data)) throw Error('已有数据库缺少凭据，请保留原目录并检查本机配置')
    mkdirSync(local, {recursive:true})
    const sid=call('whoami.exe',['/user','/fo','csv','/nh']).stdout.match(/S-1-[0-9-]+/)[0]
    call('icacls.exe',[local,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'])
    writeFileSync(file, JSON.stringify(Object.fromEntries(roles.map(r=>[r,randomBytes(24).toString('hex')]))),{flag:'wx'})
  }
  if(existsSync(join(data,'PG_VERSION'))) return
  const temp = join(local,'init-'+randomBytes(8).toString('hex'))
  writeFileSync(temp, options('lab_admin').password+'\n',{flag:'wx'})
  try {
    call(join(bin,'initdb.exe'), ['-D',data,'-U','lab_admin','--pwfile='+temp,'-A','scram-sha-256','--encoding=UTF8','--locale=C','--data-checksums'])
  } finally { unlinkSync(temp) }
}
function start(dir, dbPort) {
  if(!running(dir)) ctl(dir,'-l',join(local,'postgres-'+dbPort+'.log'),'-o','-h 127.0.0.1 -p '+dbPort,'-w','start')
}
export function stop(dir=data) {
  if(running(dir)) ctl(dir,'-m','fast','-w','stop')
}
export async function setup(database='superagent_lab') {
  if(!/^(superagent_lab|test_[a-f0-9]{16})$/.test(database)) throw Error('仅允许本地实验数据库')
  init()
  start(data,port)
  await admin('postgres',async c=>{
    if(resolve((await c.query('show data_directory')).rows[0].data_directory)!==resolve(data)) throw Error('数据库目录不匹配')
    for(const role of roles.slice(1)){
      if(!(await c.query('select 1 from pg_roles where rolname=$1',[role])).rowCount){
        const pw=options(role).password
        if(!/^[a-f0-9]{48}$/.test(pw)) throw Error('本机凭据格式错误')
        await c.query("create role "+role+" login password '"+pw+"'")
      }
    }
    if(!(await c.query('select 1 from pg_database where datname=$1',[database])).rowCount)
      await c.query('create database '+database)
    await c.query('grant create on database '+database+' to lab_app')
  })
  await admin(database,c=>c.query(readFileSync(new URL('./schema.sql',import.meta.url),'utf8')))
}
export async function backup() {
  if(!running()) throw Error('请先执行 npm run setup')
  const dest=join(local,'backup-'+Date.now())
  const check=async c=>(await c.query('select id, state, result from lab.task order by id')).rows
  const before=await admin('superagent_lab',check)
  stop()
  try { cpSync(data,dest,{recursive:true,errorOnExist:true,force:false}) }
  finally { start(data,port) }
  const copy=dest+'-verify'
  cpSync(dest,copy,{recursive:true,errorOnExist:true,force:false})
  start(copy,port+1)
  try {
    const after=await admin('superagent_lab',check,port+1)
    if(JSON.stringify(before)!==JSON.stringify(after)) throw Error('还原结果与备份前不同')
    console.log('已在独立目录验证还原，任务数',after.length,'备份路径',dest)
  } finally { stop(copy) }
}
