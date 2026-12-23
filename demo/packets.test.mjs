import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packets, terms, store } from './packets.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const fields = new URLSearchParams({title:'签到',start:'2030-02-01',end:'2030-02-02',each:'5',total:'20'})
test('China dates are inclusive, quantities are whole and positive',()=>{
 const t=Date.parse('2030-02-01T00:00:00+08:00')/1000
 assert.deepEqual(terms(fields,t),{title:'签到',each:5,total:20,start:t,end:t+2*86400})
 for(const [k,v] of [['total','19'],['each','0'],['each','-2'],['end','2030-02-30'],['end','2030-01-30']]){
   const f=new URLSearchParams(fields);f.set(k,v);assert.equal(terms(f,t),null)
 }
})
test('owner confirmation, simulated transfer, replay after restart, close and automatic refund',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'packet-')),'db')
 const origin='https://point-demo.xjdao.net',owner={id:'owner',handle:'owner'}, guest={id:'guest',handle:'guest'}
 const id='a'.repeat(32),path='/packets/'+id,base=new URL('https://xjdao.net')
 const ledger=new Map()
 const config={file,origin,base,profile:async(_,id)=>id===guest.id?guest:({...owner,nickname:'发放者'}),sign:()=> 'signature',page:(r,status,html)=>Object.assign(r,{status,html}),escape:String,
 request:async(url,body,key)=>{
    const a=ledger.get(key)
    assert.ok(a)
    if(url.endsWith('/current'))return a
    if(url.endsWith('/close')){a.closed=true;a.refunded=a.budget-a.distributed;return a}
    assert.equal(url,'/v1/app-wallets/test/transfers')
    assert.deepEqual(body,{recipient_id:'guest',amount:5,idempotency_key:'claim:guest'})
    a.distributed+=5
    return {amount:5,recipient_id:'guest',transaction_id:'tx1'}
 }}
 let app=packets(config)
 const run=async(user,path,body,source=origin)=>{
   const req=Object.assign([body],{method:body===undefined?'GET':'POST',headers:{origin:source}})
   const res={writeHead(s,h){this.status=s;this.location=h.location},end(){}}
   await app.handler(req,res,path,user)
   return res
 }
 const today=new Date(Date.now()+28800000).toISOString().slice(0,10)
 const form=new URLSearchParams(fields);form.set('start',today);form.set('end',today);form.set('draft',id)
 const draft=await run(owner,'/packets',String(form))
 assert.ok(draft.location.startsWith(base.origin+'/packet-confirm?ticket='))
 const db=store(file)
 const p=db.prepare('SELECT * FROM packets').get()
 assert.ok(!draft.location.includes(p.secret))
 const a={wallet_id:'test',name:'packet-'+id,owner_id:'owner',budget:20,starts_at:p.start,expires_at:p.end,closed:false,distributed:0,refunded:0}
 ledger.set(p.secret,a)
 assert.ok((await run(owner,path)).html.includes(origin+path))
 assert.ok((await run(null,path)).html.includes('next='))
 assert.match((await run(null,path+'/records')).html,/暂无领取记录/)
 assert.equal((await run(guest,path+'/close','')).status,403)
 assert.equal((await run(guest,path+'/claim','','https://other.invalid')).status,403)
 assert.equal((await run(guest,path+'/claim','each=1000')).status,303)
 app.stop();app=packets(config)
 await run(guest,path+'/claim','')
 assert.equal(a.distributed,5)
 assert.match((await run(guest,path)).html,/已领取 5 稻米/)
 await run(owner,path+'/close','')
 assert.equal(a.refunded,15)
 const closed=(await run(null,path)).html
 assert.match(closed,/发放人 · <strong>发放者 @owner/)
 assert.match(closed,/已关闭/)
 assert.ok(closed.includes(path+'/records'))
 const records=(await run(null,path+'/records')).html
 assert.match(records,/g\*\*\*/)
 assert.match(records,/共 5 稻米/)
 assert.doesNotMatch(records,/guest|tx1/)
 assert.match((await run(owner,path+'/records')).html,/@guest/)
 assert.match((await run(guest,path+'/records')).html,/（我）/)
 assert.equal((await run(null,path+'/records/2')).status,404)
 assert.equal((await run(owner,path+'/records','')).status,404)
 assert.match(closed,/无法继续领取/)
 assert.doesNotMatch(closed,/使用 xjdao 登录|打卡领取/)
 assert.match((await run(guest,path)).html,/已领取 5 稻米/)
 app.stop()
 app=packets({...config,profile:async()=>{throw Error('offline')}})
 assert.match((await run(null,path)).html,/公开资料暂不可用/)
 db.prepare('UPDATE packets SET closed=0,end=1,refund=0').run()
 a.closed=false;a.expires_at=1;a.refunded=0
 await app.sweep()
 assert.equal(db.prepare('SELECT refund FROM packets').get().refund,15)
 app.stop();db.close()
})

for (const live of [true,false]) test((live?'production ':'test ')+'packet pages preserve same-origin form POSTs and reject foreign origins', async t => {
  const {spawn}=await import('node:child_process')
  const {createServer}=await import('node:net')
  const {once}=await import('node:events')
  const probe=createServer().listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{
    PORT:String(port),...(live?{RICE_URL:'https://xjdao.xyz'}:{RICE_PAYMENT_KEY:'test'}),DEMO_FAUCET_HANDOFF_KEY:'local-only',PACKET_DB:':memory:'
  }})
  t.after(()=>child.kill())
  const url='http://127.0.0.1:'+port+'/packets'
  let response
  for(let i=0;i<60 && !response;i++){
    response=await fetch(url).catch(()=>null)
    if(!response)await new Promise(resolve=>setTimeout(resolve,50))
  }
  assert.equal(response.status,200)
  assert.equal(response.headers.get('referrer-policy'),'same-origin')
  assert.match(await response.text(),/<h1>乡建 DAO · 稻米红包<\/h1>/)
  if(live){
    const login=await fetch(url.replace('/packets','/faucet/login?next=/packets'),{redirect:'manual'})
    assert.equal(new URL(login.headers.get('location')).origin,'https://xjdao.xyz')
    assert.equal((await fetch(url.replace('/packets','/buy/example'),{method:'POST'})).status,404)
  }
  const denied=await fetch(url,{method:'POST',headers:{origin:'https://other.invalid'}})
  assert.equal(denied.status,403)
})
