import { randomBytes, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const date = t => new Date(t * 1000 + 28800000).toISOString().slice(0,10)
const now = () => Math.floor(Date.now()/1000)
const money = raw => /^[1-9][0-9]{0,11}$/.test(raw || '') ? Number(raw) : 0
const digest = key => createHash('sha256').update(key).digest('hex')
const rand = () => randomBytes(16).toString('hex')
const root = '/packets'
const redirect = (res,location) => {res.writeHead(303,{location,'cache-control':'no-store'});res.end()}
export function terms(fields,t=now()) {
  const title=(fields.get('title')||'').trim()
  const total=money(fields.get('total')), each=money(fields.get('each'))
  const begin=fields.get('start')||date(t), last=fields.get('end')||''
  const start=Date.parse(begin+'T00:00:00+08:00')/1000
  const end=Date.parse(last+'T00:00:00+08:00')/1000+86400
  if(!title || title.length>40 || !total || !each || total%each || !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) || date(start)!==begin || date(end-1)!==last || begin<date(t) || end<=start) return null
  return {title,total,each,start,end}
}
export function payout(wallet,key,user,amount,request) {
  return request('/v1/app-wallets/'+encodeURIComponent(wallet)+'/transfers',
    {recipient_id:user,amount,idempotency_key:'claim:'+user},key)
}
export function store(file) {
  const db=new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS packets(id TEXT PRIMARY KEY,owner TEXT,title TEXT,total INTEGER,each INTEGER,start INTEGER,end INTEGER,secret TEXT UNIQUE,wallet TEXT UNIQUE,paid INTEGER DEFAULT 0,closed INTEGER DEFAULT 0,refund INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS receipts(packet TEXT,user TEXT,tx TEXT UNIQUE,PRIMARY KEY(packet,user));`)
  return db
}
async function publicProfile(base,id) {
  const response=await fetch(new URL('/api/users/'+encodeURIComponent(id)+'/profile',base),{
    redirect:'error',signal:AbortSignal.timeout(2500)
  })
  if(response.ok)return (await response.json()).data
}
export function packets({file,request,page,escape:e,sign,origin,base,profile=publicProfile}) {
  const db=store(file)
  const read=id=>db.prepare('SELECT * FROM packets WHERE id=?').get(id)
  const receipt=(id,user)=>db.prepare('SELECT tx FROM receipts WHERE packet=? AND user=?').get(id,user)
  async function sync(p,close=false) {
    let a
    try {a=await request('/v1/app-wallets/current',null,p.secret)}
    catch(err){if(!p.wallet && err.status===401)return p; throw err}
    if(a.owner_id!==p.owner || a.budget!==p.total || a.name!=='packet-'+p.id ||
        a.starts_at!==p.start || a.expires_at!==p.end || (p.wallet && p.wallet!==a.wallet_id)) throw Error('红包钱包不匹配')
    if(!a.closed && (close || now()>=p.end)) {
      const result=await request('/v1/app-wallets/'+a.wallet_id+'/close',{},p.secret)
      a={...a,...result,distributed:p.total-result.refunded}
    }
    db.prepare('UPDATE packets SET wallet=?,paid=max(paid,?),closed=max(closed,?),refund=max(refund,?) WHERE id=?')
      .run(a.wallet_id,a.distributed,Number(a.closed),a.refunded,p.id)
    return read(p.id)
  }
  let running=false
  async function sweep() {
    if(running)return
    running=true
    try {
      for(const p of db.prepare('SELECT * FROM packets WHERE closed=0 AND end<=?').all(now())) {
        try {
          const result=await sync(p,true)
          if(!result.wallet && now()>p.end+3600) db.prepare('UPDATE packets SET closed=1 WHERE id=? AND wallet IS NULL').run(p.id)
        } catch {console.warn('红包到期对账失败，将重试',p.id)}
      }
    } finally { running=false }
  }
  const timer=setInterval(sweep,60000);timer.unref()
  void sweep()
  const login=path=>'<a class="cta" href="/faucet/login?next='+encodeURIComponent(path)+'">使用 xjdao 登录</a>'
  const label=p=>!p.wallet?(p.end<=now()?'已过期':'待拨款'):p.closed?'已关闭':now()>=p.end?'已到期':p.start>now()?'未开始':p.paid>=p.total?'已领完':'领取中'
  function fundLink(p) {
    const {id,owner,title,total,each,start,end}=p
    const raw=Buffer.from(JSON.stringify({id,owner,title,total,each,start,end,digest:digest(p.secret),exp:Date.now()+600000})).toString('base64url')
    return base.origin+'/packet-confirm?ticket='+raw+'.'+sign('packet',raw)
  }
  const back='<p><a href="/packets">我的红包</a></p>' + (base.origin === "https://xjdao.xyz" ? '' : '<a href="/">积分商店</a>')
  const fail=(res,text)=>page(res,400,'<h2>'+text+'</h2>'+back)
  const handler=async(req,res,path,user)=>{
    const post=req.method==='POST'
    if(post && req.headers.origin!==origin)return page(res,403,'来源无效')
    if(!post && req.method!=='GET')return page(res,405,'请求方式无效')
    if(path===root) {
      if(!user)return page(res,200,'<h2>打卡红包</h2><p>用稻米发一个专属红包，分享链接给朋友，每人领取一次。</p>'+login(root)+back)
      if(post){
        let body=''
        for await(const data of req){body+=data;if(body.length>4096)return fail(res,'表单过长')}
        const fields=new URLSearchParams(body)
        const values=terms(fields),id=fields.get('draft')
        if(!values || !/^[a-f0-9]{32}$/.test(id))return fail(res,'请检查日期和整数金额，预算需能被每人金额整除。')
        const {title,total,each,start,end}=values
        const key='wallet_'+randomBytes(32).toString('base64url')
        db.prepare('INSERT OR IGNORE INTO packets(id,owner,title,total,each,start,end,secret) VALUES(?,?,?,?,?,?,?,?)').run(id,user.id,title,total,each,start,end,key)
        const p=read(id)
        if(p.owner!==user.id)return fail(res,'请刷新页面重新创建')
        return redirect(res,p.wallet?root+'/'+id:fundLink(p))
      }
      const rows=db.prepare('SELECT * FROM packets WHERE owner=? ORDER BY rowid DESC').all(user.id)
      const today=date(now())
      return page(res,200,`<h2>发个打卡红包</h2><p>当前账号 @${e(user.handle)} · 每个账号限领一份</p>
      <form method="post"><input type="hidden" name="draft" value="${rand()}">
      <label>红包名称<input name="title" maxlength="40" required value="今日打卡"></label>
      <div class="pair"><label>总预算（稻米）<input type="number" name="total" min="1" required value="100"></label>
      <label>每人（稻米）<input type="number" name="each" min="1" required value="10"></label></div>
      <div class="pair"><label>开始日期<input type="date" name="start" min="${today}" value="${today}" required></label>
      <label>截止日期<input type="date" name="end" min="${today}" value="${today}" required></label></div>
      <p>北京时间，含截止当天。总预算需为每人金额的整数倍。关闭或到期后，剩余稻米原路退回。</p>
      <button>下一步 · 去 xjdao 确认拨款</button></form>
      <h3>我发出的红包</h3>${rows.map(p=>'<a class="row" href="/packets/'+p.id+'">'+e(p.title)+' · '+p.total+' 稻米 <b>'+label(p)+'</b></a>').join('')||'还没有红包'}`+back)
    }
    const m=/^\/packets\/([a-f0-9]{32})(?:\/(claim|close|records)(?:\/([1-9][0-9]{0,6}))?)?$/.exec(path)
    let p=m && read(m[1])
    const records=m?.[2]==='records'
    if(!p || (m[3] && !records) || post!==Boolean(m[2] && !records))return page(res,404,'红包不存在'+back)
    const owner=user?.id===p.owner, url=root+'/'+p.id
    if(post && (!user || (m[2]==='close'&&!owner)))return page(res,403,'请使用正确的账号登录。'+login(url))
    if(!p.wallet && !owner)return page(res,404,'红包尚未开放'+back)
    if(!p.closed)p=await sync(p,m[2]==='close')
    if(post) {
      if(m[2]==='claim' && !receipt(p.id,user.id)) {
        if(!p.wallet || now()<p.start)return fail(res,'红包尚未开始')
        // Rice checks the deadline and closure atomically, but can recover a lost response after closure.
        try {
          const r=await payout(p.wallet,p.secret,user.id,p.each,request)
          if(r.amount!==p.each || r.recipient_id!==user.id || !r.transaction_id)throw Error('请刷新核对收款记录')
          db.prepare('INSERT OR IGNORE INTO receipts VALUES (?,?,?)').run(p.id,user.id,r.transaction_id)
        } catch(err){if(err.status!==409)throw err;return fail(res,'红包已关闭、已到期或已领完。')}
      }
      return redirect(res,url)
    }
    if(records){
      const number=Number(m[3] || 1),offset=(number-1)*10
      const rows=db.prepare('SELECT user FROM receipts WHERE packet=? ORDER BY rowid LIMIT 11 OFFSET ?').all(p.id,offset)
      if(offset && !rows.length)return page(res,404,'没有这一页'+back)
      const items=await Promise.all(rows.slice(0,10).map(async ({user:id},index)=>{
        const info=await profile(base,id).catch(()=>null)
        const valid=info?.id===id && info.handle
        const full=owner || user?.id===id
        const display=valid ? (full ? (info.nickname || '')+' @'+info.handle :
          Array.from(info.nickname || info.handle)[0]+'***') : '领取者'
        return '<div class="claim-row"><span>'+(offset+index+1)+'. '+e(display)+(user?.id===id?'（我）':'')+'</span><b>'+p.each+' 稻米</b></div>'
      }))
      const link=n=>url+'/records/'+n
      return page(res,200,`<a href="${url}">← 返回红包</a><h2>领取记录</h2>
        <strong>${e(p.title)} · ${label(p)}</strong>
        <p>已领取 ${p.paid/p.each} / ${p.total/p.each} 份 · 共 ${p.paid} 稻米</p>
        ${items.join('') || (p.paid?'领取明细同步中':'暂无领取记录')}
        <p>${offset?'<a href="'+link(number-1)+'">上一页</a> · ':''}第 ${number} 页${rows.length>10?' · <a href="'+link(number+1)+'">下一页</a>':''}</p>
        ${owner?'':'<p>其他领取人的账号已隐藏。</p>'}`)
    }
    const got=user && receipt(p.id,user.id)
    const share=origin+url
    const sender=await profile(base,p.owner).catch(()=>null)
    const handle=sender?.id===p.owner && sender.handle ? sender.handle : owner && user.handle
    const nickname=sender?.id===p.owner && sender.nickname
    const name=handle ? (nickname ? e(nickname)+' ' : '')+'@'+e(handle) : '公开资料暂不可用'
    const status=label(p)
    const ended=p.closed || now()>=p.end || p.paid>=p.total
    let content=`<div class="seal">稻</div><h2>${e(p.title)} <span class="packet-state${ended?' ended':''}">${status}</span></h2>
      <p>发放人 · <strong>${name}</strong></p>
      <p>${ended?'该红包已结束，无法继续领取。':'每个账号限领一次'}</p>
      <div class="amount">${p.each} <small>稻米 / 人</small></div>
      <p>已领取 ${p.paid/p.each} / ${p.total/p.each} 份 · <a href="${url}/records">领取记录 →</a></p>
      <progress max="${p.total}" value="${p.paid}"></progress>
      <p>${date(p.start)} 至 ${date(p.end-1)}（北京时间）</p>`
    if(user)content+='<p>当前账号 @'+e(user.handle)+'</p>'
    if(got)content+='<h3>已领取 '+p.each+' 稻米</h3><p>交易编号 '+e(got.tx)+'</p>'
    else if(status==='领取中')content+=user?'<form method="post" action="'+url+'/claim"><button>打卡领取 '+p.each+' 稻米</button></form>':login(url)
    else if(!user && !ended)content+=login(url)
    if(owner) {
      if(!p.wallet && now()<p.end)content+='<a class="cta" href="'+fundLink(p)+'">继续确认拨款</a>'
      if(p.wallet && !p.closed)content+='<label>领取链接<input id="packet-link" readonly value="'+share+'"></label><div class="pair"><button id="packet-copy">复制链接</button><button hidden id="packet-share">分享红包</button></div><p role="status" id="packet-notice"></p><script src="/share.js" defer></script><details><summary>关闭红包并退回余款</summary><p>关闭后不能再领取，当前剩余 '+(p.total-p.paid)+' 稻米，按关闭时余额退回。</p><form method="post" action="'+url+'/close"><button>确认关闭并退款</button></form></details>'
      if(p.closed && p.wallet)content+='<p>已原路退回 '+p.refund+' 稻米</p>'
    }
    return page(res,200,content+back)
  }
  return {handler,sweep,stop:()=>{clearInterval(timer);db.close()}}
}
