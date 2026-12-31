import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {admin} from '../db.js'
import {open,queue,transaction} from '../lab.js'
import {serve} from '../server.js'
import {A,B,event,validate,checkReport,mock,decide,loginStates,selectMessage} from '../contracts.js'
import report from '../contracts/v1/report.json' with {type:'json'}

const db='test_'+randomBytes(8).toString('hex')
let lab
before(async()=>{lab=await open(db)})
after(async()=>{
  if(!lab)return
  await lab.close()
  // Only this suite's freshly generated database, never the demo or an external database.
  if(/^test_[a-f0-9]{16}$/.test(db))await admin('postgres',c=>c.query('DROP DATABASE '+db))
})
const fresh=()=>({...event,eventId:randomUUID(),deliveryId:randomUUID(),requestId:randomUUID()})
const data=async (user,id)=> (await lab.read(user,id,'c1')).task
const count=async ()=> (await lab.app.query("select count(*)::int n from pgboss.job where name=$1",[queue])).rows[0].n

test('B01 H01 校验版本、交付号、回报序号、旧代次和停止状态',async()=>{
  validate(event)
  const current={ticketId:'t01',workerId:'mail01',epoch:1,seq:0}
  assert.equal(checkReport(report,current),'accept')
  assert.equal(checkReport(report,{...current,epoch:2}),'audit-only')
  assert.equal(checkReport(report,{...current,stopped:true}),'audit-only')
  assert.throws(()=>checkReport({...report,seq:undefined},current),/MISSING_seq/)
  assert.throws(()=>checkReport({...report,seq:3},current),/OUT_OF_ORDER/)
  await assert.rejects(lab.submit(A,{...event,deliveryId:undefined}),/MISSING_deliveryId/)
  await assert.rejects(lab.submit(A,{...event,version:'v2'}),/UNKNOWN_VERSION/)
  assert.equal(await count(),0)
})
test('C01 C02 未登录、伪造身份、目标不明、跨账号均不派工',async()=>{
  assert.equal((await lab.submit(null,event)).decision,'reject')
  assert.equal((await lab.submit(A,event,{ambiguous:true})).decision,'clarify')
  await assert.rejects(lab.submit(B,{...event,actor:'A'}),/UNEXPECTED_FIELD/)
  await assert.rejects(lab.submit(B,event),/DENIED/)
  assert.equal(await count(),0)
})
test('C03 C04 观察与关闭模式、停机和明确请求',async()=>{
  for(const mode of ['off','observe']){
    assert.equal((await lab.submit(A,event,{mode,explicit:false})).decision,mode==='off'?'ignore':'observe')
    assert.equal(decide(A,{mode}),'accept')
    assert.equal((await lab.submit(A,event,{mode,halt:true})).decision,'reject')
  }
  assert.equal(await count(),0)
})
test('A05 固定选信快照，插入六封新信后仍可查到旧信',async()=>{
  const selected=selectMessage(A,'s1',2)
  await admin(db,async c=>{
    await c.query('begin')
    try{
      await c.query("insert into lab.mail select 'demo','A','new'||i,'新邮件','模拟内容' from generate_series(1,6) i")
      await c.query('set local role lab_app')
      await c.query("select set_config('lab.org','demo',true),set_config('lab.actor','A',true)")
      const rows=(await c.query("select message from lab.mail order by (message like 'new%') desc, message")).rows
      assert(rows.findIndex(row=>row.message===selected.message)>=5)
      assert.deepEqual(selectMessage(A,'s1',2),event.inputRefs)
      assert.throws(()=>selectMessage(B,'s1',2),/DENIED/)
    }finally{await c.query('rollback')}
  })
})
test('N01 N03 N04 前后台非管理员连接、跨组织隔离、事务结束后清空身份',async()=>{
  for(const pool of [lab.app,lab.worker]){
    const c=await pool.connect()
    try{
      const role=(await c.query('select rolsuper,rolbypassrls from pg_roles where rolname=current_user')).rows[0]
      assert.deepEqual(role,{rolsuper:false,rolbypassrls:false})
      for(const [who,expected] of [[A,['m1','m2']],[B,['m3']],[{org:'other',actor:'A'},['m2']]]){
        await c.query('begin')
        await c.query("select set_config('lab.org',$1,true),set_config('lab.actor',$2,true)",[who.org,who.actor])
        const rows=(await c.query('select org,message from lab.mail order by message')).rows
        assert.deepEqual(rows.map(r=>r.message),expected)
        assert(rows.every(r=>r.org===who.org))
        await c.query('commit')
        assert.equal((await c.query('select * from lab.mail')).rowCount,0)
      }
    }finally{c.release(true)}
  }
  await assert.rejects(transaction(lab.app,B,c=>c.query("insert into lab.task(org,actor,id,delivery,request,revision,thread,message) values('demo','A',gen_random_uuid(),'x','x',1,'c1','m2')")),{code:'42501'})
})
test('I01 I02 强制回滚时业务记录和 pg-boss 作业一起消失',async()=>{
  let id
  await assert.rejects(lab.submit(A,event,{},async key=>{
    id=key
    assert.equal(await count(),0)
    throw Error('forced failure')
  }),/forced failure/)
  assert(id)
  await assert.rejects(data(A,id),/DENIED/)
  assert.equal(await count(),0)
  assert.equal(await lab.workOnce(),null)
})
test('B02 G04 同一投递并发十次、换交付号、两次独立修订',async()=>{
  const all=await Promise.all(Array.from({length:10},()=>lab.submit(A,event)))
  const id=all[0].id
  assert.equal(all.filter(r=>r.decision==='accept').length,1)
  assert(all.every(r=>r.id===id))
  assert.equal((await lab.submit(A,{...event,deliveryId:'retry'})).id,id)
  assert.equal(await count(),1)
  assert.deepEqual((await lab.boss.getJobById(queue,id)).data,{id})
  assert.equal(await lab.workOnce(),id)
  assert.equal((await lab.boss.getJobById(queue,id)).state,'completed')
  assert.equal(await lab.workOnce(),null)
  assert.equal((await data(A,id)).result,report.summary)
  assert.equal((await data(A,id)).executions,1)
  await assert.rejects(data(B,id),/DENIED/)
  await assert.rejects(lab.read(A,id,'c2'),/DENIED/)
  for(const revision of [2,3]){
    const next=await lab.submit(A,{...event,deliveryId:'del'+revision,revision})
    assert.notEqual(next.id,id)
    assert.equal(await lab.workOnce(),next.id)
  }
})
test('回执前异常后重新领取，摘要与执行次数不重复',async()=>{
  const {id}=await lab.submit(A,fresh())
  await assert.rejects(lab.workOnce(()=>{throw Error('lost ack')}),/lost ack/)
  assert.equal((await data(A,id)).state,'done')
  assert.equal(await lab.workOnce(),id)
  assert.equal((await data(A,id)).executions,1)
  assert.equal((await lab.read(A,id,'c1')).progress.length,2)
})
test('停止后即使被领取也不再执行',async()=>{
  const {id}=await lab.submit(A,fresh())
  await assert.rejects(lab.cancel(B,id),/NOT_ACTIVE/)
  await lab.cancel(A,id)
  await lab.workOnce()
  const row=await data(A,id)
  assert.equal(row.state,'stopped')
  assert.equal(row.executions,0)
})
test('Q01 R01 三种模拟能力、未知能力、取消、超时和只读限制',async()=>{
  for(const capability of ['email.summarize','research.mock','video.mock']){
    assert.ok(await mock({...event,capability},report.summary))
  }
  await assert.rejects(mock({...event,capability:'email.send'}),/UNKNOWN_CAPABILITY/)
  await assert.rejects(mock({...event,constraints:{readOnly:false}}),/READ_ONLY/)
  await assert.rejects(mock(event,'',{signal:AbortSignal.abort()}),/CANCELLED/)
  await assert.rejects(mock(event,'',{timeout:5,delay:100}),/TIMEOUT/)
})
test('O05 拒绝重复、错配和过期的模拟登录状态',()=>{
  const login=loginStates(),key=login.issue(A)
  assert.equal(login.consume(key,A),A)
  assert.throws(()=>login.consume(key,A),/INVALID_CALLBACK/)
  assert.throws(()=>login.consume(login.issue(A),B),/INVALID_CALLBACK/)
  assert.throws(()=>login.consume(login.issue(A),A,Date.now()+61000),/INVALID_CALLBACK/)
})
test('A05 M05 HTTP 与 SSE：断线后只补结果，切换账号或会话拒绝访问',async()=>{
  const server=await serve(lab,0)
  const url='http://127.0.0.1:'+server.address().port
  const post=(path,cookie='')=>fetch(url+path,{method:'POST',headers:{cookie,origin:url,'X-Lab':'demo'}})
  const get=(path,cookie,seq=0)=>fetch(url+path,{headers:{cookie,'Last-Event-ID':String(seq)}})
  try{
    assert.match(await (await fetch(url)).text(),/在会话里总结邮件/)
    assert.equal((await fetch(url+'/session/A',{method:'POST'})).status,403)
    const a=(await post('/session/A')).headers.get('set-cookie').split(';')[0]
    const b=(await post('/session/B')).headers.get('set-cookie').split(';')[0]
    const req='/summary?request='+randomUUID()
    assert.equal((await post(req,b)).status,403)
    const {id}=await (await post(req,a)).json()
    assert(id)
    const path='/events/'+id
    assert.match(await (await get(path,a)).text(),/queued/)
    await lab.workOnce()
    assert.equal((await get(path,b)).status,403)
    assert.equal((await get(path+'?thread=c2',a)).status,403)
    const result=await (await get(path,a,1)).text()
    assert.match(result,/客户希望下周演示产品/)
    assert(!result.includes('queued'))
    assert.equal((await get(path,a,2)).status,204)
    assert.equal((await (await post(req,a)).json()).id,id)
  }finally{await new Promise(resolve=>server.close(resolve))}
})
