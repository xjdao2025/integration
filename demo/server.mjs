import { semiLogin, xjdaoLogin } from './semi.mjs'
import { createServer } from 'node:http'
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from 'node:crypto'

const base = new URL(process.env.RICE_URL || 'https://xjdao.net')
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw new Error('RICE_URL must be an HTTP(S) origin without credentials')
const credential = process.env.RICE_PAYMENT_KEY
if (!credential) throw new Error('Set RICE_PAYMENT_KEY to the registered app credential')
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

const faucetApp = process.env.DEMO_FAUCET_APP_ID
const faucetKey = process.env.DEMO_FAUCET_APP_KEY
const handoffKey = process.env.DEMO_FAUCET_HANDOFF_KEY
const siteOrigin = 'https://point-demo.xjdao.net'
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
async function faucet(req, res, path) {
  if (!faucetApp || !faucetKey || !handoffKey) return page(res, 503, '<p>领取暂未开放。</p>')
  if (req.method === 'GET' && path === '/faucet/login') {
    const state = randomBytes(32).toString('hex')
    res.writeHead(303, { location: new URL('/point-demo-connect?state=' + state, base).href,
      'set-cookie': cookie('demo-state', state, 600), 'cache-control': 'no-store' })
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
    res.writeHead(303, { location: '/faucet', 'cache-control': 'no-store', 'set-cookie': [
      cookie('demo-state', '', 0), cookie('demo-user', payload + '.' + sign('session', payload), 600)] })
    return res.end()
  }
  const user = verify('session', readCookie(req, 'demo-user'))
  const home = '<p><a href="/">返回积分商店</a></p>'
  if (req.method === 'GET' && path === '/faucet') return page(res, 200,
    '<h2>领取 Demo 积分</h2><p>每个账号限领一次 10 DEMO。</p>' + (user ?
    '<p>领取账号：' + escape(user.handle) + '</p><form method="post" action="/faucet/claim"><button>领取 10 DEMO</button></form>' :
    '<a href="/faucet/login">使用 xjdao 账号登录</a>') + home)
  if (req.method === 'POST' && path === '/faucet/claim') {
    if (req.headers.origin !== siteOrigin || !user) return page(res, 403, '<a href="/faucet">返回领取页重新登录</a>')
    const result = await rice('/v1/faucet-apps/' + encodeURIComponent(faucetApp) + '/claims', { user_id: user.id }, faucetKey)
    return page(res, 200, '<p>已领取 ' + escape(result.amount) + ' DEMO。交易编号：<code>' + escape(result.transaction_id) + '</code></p>' + home)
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
  if (!response.ok) throw new Error('Rice 返回 HTTP ' + response.status)
  return (await response.json()).data
}

function page(res, status, content) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; form-action 'self' ${base.origin}; frame-ancestors 'none'`,
  })
  res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>积分商店 Demo</title><main><h1>积分商店 Demo</h1>' + content + '</main></html>')
}

const loginUi = { prefix, cookie, readCookie, escape, page }
const semi = semiLogin(loginUi)
const xjdao = xjdaoLogin(loginUi)

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname.startsWith('/auth/xjdao/')) return await xjdao.handle(req, res, url)
    if (url.pathname.startsWith('/auth/semi/')) return await semi.handle(req, res, url)
    if (url.pathname === '/faucet' || url.pathname.startsWith('/faucet/')) return await faucet(req, res, url.pathname)
    if (req.method === 'GET' && url.pathname === '/') {
      const draft = randomUUID()
      orders.set(draft, { draft })
      return page(res, 200, semi.panel(req) + xjdao.panel(req) + '<p><a href="https://point-demo.xjdao.net/faucet">领取 10 Demo 积分</a></p><p>社区活动纪念卡 · 10 积分</p><form method="post" action="' + prefix + '/buy/' + draft + '"><button>前往 Rice 付款</button></form>')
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
    return page(res, 502, '<p>' + escape(error.message) + '</p><p>如遇超时，请返回上一页重试或刷新查单。</p>')
  }
}).listen(Number(process.env.PORT || 19500), process.env.DEMO_BIND || '127.0.0.1')
