import { readFileSync } from 'node:fs'
import { packets, payout } from './packets.mjs'
import { semiLogin, xjdaoLogin } from './semi.mjs'
import { createServer } from 'node:http'
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from 'node:crypto'

const base = new URL(process.env.RICE_URL || 'https://xjdao.net')
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw new Error('RICE_URL must be an HTTP(S) origin without credentials')
const credential = process.env.RICE_PAYMENT_KEY
const live = base.origin === 'https://xjdao.xyz'
if (!live && !credential) throw new Error('Set RICE_PAYMENT_KEY to the registered app credential')
const expectedPoint = process.env.RICE_POINT_ID
const expectedPayee = process.env.RICE_PAYEE_ACCOUNT_ID
for (const value of [expectedPoint, expectedPayee]) {
  if (value && !/^[2-7a-z]{13}$/.test(value)) throw new Error('Invalid expected Point/account ID')
}
function verifyOrder(order) {
  if (expectedPoint && order.point_id !== expectedPoint) throw new Error('Rice 订单积分与商店配置不一致')
  if (expectedPayee && order.payee_account_id !== expectedPayee) throw new Error('Rice 订单收款账户与商店配置不一致')
  return order
}
const prefix = process.env.DEMO_PATH || ''
if (prefix && !/^\/[a-z0-9-]+$/.test(prefix)) throw new Error('Invalid DEMO_PATH')
const orders = new Map()
const escape = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])

const faucetWallet = process.env.DEMO_WALLET_ID
const faucetKey = process.env.DEMO_WALLET_KEY
const handoffKey = process.env.DEMO_FAUCET_HANDOFF_KEY
if (live && (!handoffKey || !process.env.PACKET_DB || credential)) throw new Error('Production requires isolated packet configuration')
const siteOrigin = live ? 'https://point-demo.xjdao.xyz' : 'https://point-demo.xjdao.net'
const cookie = (name, value, seconds) => `__Host-${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`
function readCookie(req, name) {
  return (req.headers.cookie || '').split('; ').find(part => part.startsWith('__Host-' + name + '='))?.split('=')[1]
}
function sign(purpose, payload) {
  return createHmac('sha256', handoffKey).update('point-demo-' + purpose + ':' + payload).digest('base64url')
}
function verify(purpose, value) {
  const parts = (value || '').split('.')
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null
  if (!timingSafeEqual(Buffer.from(parts[1]), Buffer.from(sign(purpose, parts[0])))) return null
  const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString())
  return data.exp > Date.now() && /^[2-7a-z]{13}$/.test(data.id) ? data : null
}
const validNext = path => /^\/packets(?:\/[a-f0-9]{32})?$/.test(path||'') ? path : (live ? '/packets' : '/faucet')
async function faucet(req, res, path) {
  if (!handoffKey) return page(res, 503, '<p>领取暂未开放。</p>')
  if (req.method === 'GET' && path === '/faucet/login') {
    const next = new URL(req.url, siteOrigin).searchParams.get('next') || '/faucet'
    const state = randomBytes(32).toString('hex')
    res.writeHead(303, { location: new URL('/point-demo-connect?state=' + state, base).href,
      'set-cookie': [cookie('demo-state', state, 600),cookie('demo-next',validNext(next),600)], 'cache-control': 'no-store' })
    return res.end()
  }
  if (req.method === 'POST' && path === '/faucet/callback') {
    if (req.headers.origin !== base.origin) return page(res, 403, '<p>登录来源无效。</p>')
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 4096) return page(res, 413, '<p>登录请求过长。</p>')
    }
    const proof = verify('handoff', new URLSearchParams(body).get('ticket'))
    if (!proof || !proof.state || proof.state !== readCookie(req, 'demo-state')) return page(res, 403, '<a href="/faucet/login">登录已过期，重新登录</a>')
    const payload = Buffer.from(JSON.stringify({ id: proof.id, handle: proof.handle, exp: Date.now() + 600000 })).toString('base64url')
    res.writeHead(303, { location: validNext(readCookie(req,'demo-next')), 'cache-control': 'no-store', 'set-cookie': [
      cookie('demo-state', '', 0), cookie('demo-user', payload + '.' + sign('session', payload), 600)] })
    return res.end()
  }
  const user = verify('session', readCookie(req, 'demo-user'))
  if(!faucetWallet || !faucetKey)return page(res,503,'旧领取活动暂未开放')
  const home = '<p><a href="/">返回积分商店</a></p>'
  if (req.method === 'GET' && path === '/faucet') return page(res, 200,
    '<h2>领取稻米</h2><p>每个账号限领一次 10 稻米。</p>' + (user ?
    '<p>领取账号：' + escape(user.handle) + '</p><form method="post" action="/faucet/claim"><button>领取 10 稻米</button></form>' :
    '<a href="/faucet/login">使用 xjdao 账号登录</a>') + home)
  if (req.method === 'POST' && path === '/faucet/claim') {
    if (req.headers.origin !== siteOrigin || !user) return page(res, 403, '<a href="/faucet">返回领取页重新登录</a>')
    const result = await payout(faucetWallet,faucetKey,user.id,10,rice)
    return page(res, 200, '<p>已领取 ' + escape(result.amount) + ' 稻米。交易编号：<code>' + escape(result.transaction_id) + '</code></p>' + home)
  }
  return page(res, 404, '<p>页面不存在。</p>')
}

async function rice(path, body, key = credential) {
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const error = (await response.json().catch(()=>({}))).error
    const message = {budget_exhausted:'已领完，钱包余额不足。',inactive_wallet:'活动已关闭。',expired:'活动已到期。',not_started:'活动尚未开始。'}[error]
    throw Object.assign(new Error(message || 'Rice 返回 HTTP ' + response.status),{status:response.status})
  }
  return (await response.json()).data
}

function page(res, status, content) {
  const title=live || res.packetPage ? '稻米红包' : '积分商店'
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy':'same-origin',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; form-action 'self' ${base.origin}; frame-ancestors 'none'`,
  })
  res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>乡建 DAO · ' + title + '</title><style>*{box-sizing:border-box}body{margin:0;background:#f8f2e8;color:#40271c;font:16px/1.6 system-ui,sans-serif}main{width:min(94%,480px);margin:24px auto;padding:24px;background:#fffdf8;border-radius:24px;border-top:7px solid #b93827;box-shadow:0 14px 50px #57220110;overflow-wrap:anywhere}h1{font-size:13px;letter-spacing:.14em;color:#ad392a}.packet-state{display:inline-block;vertical-align:middle;font-size:14px;border-radius:99px;padding:4px 12px;color:#16563c;background:#def3e5}.packet-state.ended{color:#7b2f24;background:#fbe3db}h2{font-size:28px;line-height:1.3;margin:16px 0}p,label{font-size:14px;color:#76574a}a,summary{color:#a33422}[hidden]{display:none}button,.cta{display:block;border:none;width:100%;padding:14px;border-radius:14px;background:#b63725;color:white;font:bold 16px system-ui;text-align:center;text-decoration:none;cursor:pointer}input,textarea{display:block;min-width:0;width:100%;padding:12px 8px;font:16px system-ui;color:#372217;background:#fff;border:1px solid #e4d6c7;border-radius:10px;margin:6px 0 15px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}label{display:block;min-width:0}.row{display:block;padding:12px 0;border-top:1px solid #eee1d3;text-decoration:none}.claim-row{display:flex;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid #eee1d3}.claim-row b{white-space:nowrap;color:#ad392a}.row b{float:right}.amount{font:bold 48px system-ui;color:#ac2e1e}.amount small{font-size:16px}.seal{float:right;background:#b83222;color:#ffe3a2;padding:10px 16px;border-radius:50%;font:bold 20px/1.5 serif}progress{width:100%;accent-color:#ae3827}details{margin-top:16px}summary{cursor:pointer}</style><main><h1>乡建 DAO · ' + title + '</h1>' + content + '</main></html>')
}

const loginUi = { prefix, cookie, readCookie, escape, page }
const semi = semiLogin(loginUi)
const xjdao = xjdaoLogin(loginUi)

process.umask(0o077)
const packetApp = handoffKey && packets({file:process.env.PACKET_DB || './packets.sqlite',request:rice,page,escape,sign,origin:siteOrigin,base})
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname==='/share.js') {
      res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','x-content-type-options':'nosniff'})
      return res.end(readFileSync(new URL('./share.js',import.meta.url)))
    }
    if (url.pathname==='/packets'||url.pathname.startsWith('/packets/')) {
      res.packetPage=true
      if(!packetApp)return page(res,503,'红包功能暂未开放')
      return await packetApp.handler(req,res,url.pathname,verify('session',readCookie(req,'demo-user')))
    }
    if (live) {
      if (url.pathname === '/faucet/login' || url.pathname === '/faucet/callback') return await faucet(req,res,url.pathname)
      if (req.method === 'GET' && ['/', '/faucet'].includes(url.pathname)) {
        res.writeHead(303, {location:'/packets','cache-control':'no-store'})
        return res.end()
      }
      return page(res,404,'<a href="/packets">返回打卡红包</a>')
    }
    if (url.pathname.startsWith('/auth/xjdao/')) return await xjdao.handle(req, res, url)
    if (url.pathname.startsWith('/auth/semi/')) return await semi.handle(req, res, url)
    if (url.pathname === '/faucet' || url.pathname.startsWith('/faucet/')) return await faucet(req, res, url.pathname)
    if (req.method === 'GET' && url.pathname === '/') {
      const draft = randomUUID()
      orders.set(draft, { draft })
      return page(res, 200, '<a class="cta" href="/packets">发打卡红包 · 管理红包</a>' + semi.panel(req) + xjdao.panel(req) + '<p><a href="https://point-demo.xjdao.net/faucet">领取 10 稻米</a></p><p>社区活动纪念卡 · 10 稻米</p><form method="post" action="' + prefix + '/buy/' + draft + '"><button>前往 Rice 付款</button></form>')
    }

    if (req.method === 'POST' && url.pathname.startsWith('/buy/')) {
      const draft = url.pathname.slice(5)
      const local = orders.get(draft)
      if (!local) return page(res, 404, '<p>订单不存在。</p>')
      const order = verifyOrder(await rice('/v1/payment-intents', { external_order_id: draft, amount: '10' }))
      const checkout = new URL(order.checkout_url)
      if (checkout.origin !== base.origin || !checkout.pathname.startsWith('/point-checkout/')) {
        throw new Error('结账链接不在配置的 Rice 站点')
      }
      orders.set(order.id, local)
      res.writeHead(303, { location: checkout.href, 'cache-control': 'no-store' })
      return res.end()
    }

    if (req.method === 'GET' && url.pathname === '/return') {
      const id = url.searchParams.get('rice_order_id')
      const local = orders.get(id)
      if (!local) return page(res, 404, '<p>订单不存在。重启 Demo 会清空本地订单。</p>')
      const order = verifyOrder(await rice('/v1/payment-intents/' + encodeURIComponent(id)))
      if (order.id !== id || order.external_order_id !== local.draft || order.amount !== '10') {
        throw new Error('订单信息与商店记录不符')
      }
      if (order.status === 'succeeded' && order.transaction_id) {
        local.fulfilled ??= order.transaction_id
        return page(res, 200, '<p>已付款，纪念卡已发放。</p><p>交易编号：<code>' + escape(local.fulfilled) + '</code></p><a href="' + prefix + '/">返回商店</a>')
      }
      return page(res, 200, '<p>订单状态：' + escape(order.status) + '。确认到账后才会发放。</p><a href="">刷新查单</a>')
    }

    return page(res, 404, '<p>页面不存在。</p>')
  } catch (error) {
    return page(res, error.status===409?409:502, '<p>' + escape(error.message) + '</p><p>如遇超时，请返回上一页重试或刷新查单。</p>')
  }
}).listen(Number(process.env.PORT || 19500), process.env.DEMO_BIND || '127.0.0.1')
