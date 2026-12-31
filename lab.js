import pg from 'pg'
import {PgBoss} from 'pg-boss'
import {randomUUID} from 'node:crypto'
import {options, setup} from './db.js'
import {validate,checkReport,decide,mock,requireThat,snapshots,event} from './contracts.js'
export const queue='mock-summary'
const txDB=c=>({db:{executeSql:(text,args)=>c.query(text,args)}})

async function bind(c,{org,actor}){
  await c.query("select set_config('lab.org',$1,true),set_config('lab.actor',$2,true)",[org,actor])
}
export async function transaction(pool,session,fn){
  const c=await pool.connect()
  try{
    await c.query('BEGIN')
    if(session)await bind(c,session)
    const result=await fn(c)
    await c.query('COMMIT')
    return result
  }catch(err){
    await c.query('ROLLBACK')
    throw err
  }finally{c.release()}
}
export async function open(database='superagent_lab'){
  await setup(database)
  const config=options('lab_app',database)
  const boss=new PgBoss({...config,supervise:false,schedule:false})
  boss.on('error',e=>console.error('Queue error',e.message))
  await boss.start()
  await boss.createQueue(queue,{retryLimit:2})
  const app=new pg.Pool({...config,max:4})
  const worker=new pg.Pool({...options('lab_worker',database),max:2})
  async function submit(user,x,policy={},beforeCommit){
    validate(x)
    requireThat(x.capability==='email.summarize','NOT_QUEUEABLE')
    const decision=decide(user,policy)
    if(decision!=='accept')return {decision}
    const {org,actor}=user
    const {snapshot,message}=x.inputRefs
    requireThat(org==='demo' && snapshots[actor]?.[snapshot]?.includes(message),'DENIED')
    return transaction(app,user,async c=>{
      const id=randomUUID()
      const r=await c.query('insert into lab.task(org,actor,id,delivery,request,revision,thread,message) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id',
        [org,actor,id,x.deliveryId,x.requestId,x.revision,x.thread,message])
      if(!r.rowCount){
        const old=await c.query('select id,message,thread,request,revision from lab.task where delivery=$1 or (request=$2 and revision=$3)',[x.deliveryId,x.requestId,x.revision])
        const t=old.rows[0]
        requireThat(old.rowCount===1 && t.message===message && t.thread===x.thread && t.request===x.requestId && t.revision===x.revision,'CONFLICT')
        return {decision:'duplicate',id:t.id}
      }
      await c.query('insert into lab.routing values($1,$2,$3)',[id,org,actor])
      await c.query("insert into lab.progress values($1,$2,$3,1,'queued')",[org,actor,id])
      const job=await boss.send(queue,{id},{id,...txDB(c)})
      requireThat(job===id,'QUEUE_INSERT_FAILED')
      if(beforeCommit)await beforeCommit(id)
      return {decision,id}
    })
  }
  async function execute(id){
    return transaction(worker,null,async c=>{
      const owner=(await c.query('select org,actor from lab.routing where id=$1',[id])).rows[0]
      requireThat(owner,'NO_ROUTE')
      await bind(c,owner)
      const t=(await c.query('select * from lab.task where id=$1 for update',[id])).rows[0]
      requireThat(t,'DENIED')
      if(t.state!=='queued')return t.state
      const mail=(await c.query('select summary from lab.mail where message=$1',[t.message])).rows[0]
      requireThat(mail,'DENIED')
      const summary=await mock({...event,thread:t.thread,requestId:t.request,deliveryId:t.delivery,revision:t.revision,
        inputRefs:{snapshot:owner.actor==='A'?'s1':'s2',message:t.message}},mail.summary)
      const expected={ticketId:id,workerId:'mail01',epoch:1,seq:0}
      const report={...expected,seq:1,version:'v1',at:new Date().toISOString(),state:'done',summary}
      requireThat(checkReport(report,expected)==='accept','BAD_REPORT')
      await c.query("update lab.task set state='done',executions=executions+1,result=$2 where id=$1",[id,summary])
      await c.query("insert into lab.progress values($1,$2,$3,2,'done')",[owner.org,owner.actor,id])
      return 'done'
    })
  }
  // A crash after the worker commits but before the queue ack replays the job, not the result.
  async function workOnce(beforeAck){
    return transaction(app,null,async c=>{
      const [job]=await boss.fetch(queue,txDB(c))
      if(!job)return null
      requireThat(job.data.id===job.id,'BAD_JOB')
      await execute(job.id)
      if(beforeAck)await beforeAck(job.id)
      await boss.complete(queue,job.id,null,txDB(c))
      return job.id
    })
  }
  async function read(user,id,thread){
    return transaction(app,user,async c=>{
      const task=(await c.query('select id,request,revision,message,state,result,executions from lab.task where id=$1 and thread=$2',[id,thread])).rows[0]
      requireThat(task,'DENIED')
      const progress=(await c.query('select seq,state from lab.progress where task=$1 order by seq',[id])).rows
      return {task,progress}
    })
  }
  async function cancel(user,id){
    return transaction(app,user,async c=>{
      const r=await c.query("update lab.task set state='stopped' where id=$1 and state='queued' returning org,actor",[id])
      requireThat(r.rowCount===1,'NOT_ACTIVE')
      await c.query("insert into lab.progress values($1,$2,$3,2,'stopped')",[user.org,user.actor,id])
    })
  }
  async function close(){
    await boss.stop({graceful:false})
    await Promise.all([app.end(),worker.end()])
  }
  return {app,worker,boss,submit,workOnce,read,cancel,close}
}
