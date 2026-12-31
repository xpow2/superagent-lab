import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import event from './contracts/v1/event.json' with {type:'json'}
export {event}
export const A = {org:'demo', actor:'A'}, B = {org:'demo',actor:'B'}
export const snapshots = {A:{s1:['m1','m2']},B:{s2:['m3']}}
export function selectMessage(user, list, ordinal){
  const selected=snapshots[user?.actor]?.[list]?.[ordinal-1]
  requireThat(user?.org==='demo' && typeof selected==='string','DENIED')
  return {snapshot:list,message:selected}
}
export function requireThat(ok, code){
  if(!ok) throw Object.assign(new Error(code), {code})
}
function fields(x,names){
  requireThat(x && typeof x==='object' && !Array.isArray(x),'INVALID_INPUT')
  for (const k of names) requireThat(Object.hasOwn(x,k) && x[k] !== undefined && x[k] !== null && x[k]!=='','MISSING_'+k)
  requireThat(Object.keys(x).every(k=>names.includes(k)), 'UNEXPECTED_FIELD')
}
function header(x){
  requireThat(x.version==='v1','UNKNOWN_VERSION')
  requireThat(typeof x.at==='string' && Number.isFinite(Date.parse(x.at)),'INVALID_TIME')
}
const validId=x=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x)

export function validate(x){
  fields(x,Object.keys(event))
  header(x)
  requireThat(x.source==='square.mock' && [x.deliveryId,x.requestId,x.eventId,x.thread].every(validId),'INVALID_INPUT')
  requireThat(Number.isSafeInteger(x.revision) && x.revision>0 && x.revision<=2147483647,'INVALID_REVISION')
  fields(x.constraints,['readOnly'])
  requireThat(x.constraints.readOnly===true,'READ_ONLY')
  requireThat(['email.summarize','research.mock','video.mock'].includes(x.capability),'UNKNOWN_CAPABILITY')
  fields(x.inputRefs,['snapshot','message'])
  requireThat(Object.values(x.inputRefs).every(validId),'INVALID_INPUT')
}
export function checkReport(report,current){
  fields(report,['ticketId','version','workerId','epoch','seq','state','at','summary'])
  header(report)
  requireThat([report.seq,report.epoch].every(n=>Number.isSafeInteger(n)&&n>0),'INVALID_REPORT')
  requireThat(report.state==='done' && typeof report.summary==='string' && report.summary.length>0,'INVALID_RESULT')
  requireThat(report.ticketId===current.ticketId && report.workerId===current.workerId,'WRONG_WORKER')
  if(report.epoch<current.epoch || current.stopped) return 'audit-only'
  requireThat(report.epoch===current.epoch,'WRONG_EPOCH')
  requireThat(report.seq===current.seq+1,'OUT_OF_ORDER')
  return 'accept'
}
export function decide(session,{mode='observe',explicit=true,halt=false,ambiguous=false}={}){
  if(halt || !session?.org || !session?.actor || !['off','observe'].includes(mode))return 'reject'
  if(!explicit)return mode==='observe'?'observe':'ignore'
  return ambiguous?'clarify':'accept'
}
export async function mock(x,summary,{signal,timeout=1000,delay=0}={}){
  validate(x)
  const timer=AbortSignal.timeout(timeout)
  const combined=signal ? AbortSignal.any([timer,signal]) : timer
  try{ await wait(delay,null,{signal:combined}) }
  catch(e){
    if(e.name!=='AbortError')throw e
    requireThat(false,signal?.aborted?'CANCELLED':'TIMEOUT')
  }
  const output={'email.summarize':summary,'research.mock':'模拟调研结果','video.mock':'模拟分镜'}
  requireThat(typeof output[x.capability]==='string','INVALID_RESULT')
  return output[x.capability]
}
export function loginStates(){
  const pending=new Map()
  return {
    issue(user){const state=randomUUID();pending.set(state,{user,expires:Date.now()+60000});return state},
    consume(state,user,now=Date.now()){
      const record=pending.get(state)
      pending.delete(state)
      requireThat(record && record.user===user && now<record.expires,'INVALID_CALLBACK')
      return record.user
    }
  }
}
