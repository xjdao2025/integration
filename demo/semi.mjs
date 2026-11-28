import { createHash, randomBytes } from 'node:crypto'

const random = () => randomBytes(32).toString('base64url')

export function semiLogin({ prefix, cookie, readCookie, escape, page }) {
  const env = process.env
  const client = env.SEMI_CLIENT_ID
  const secret = env.SEMI_CLIENT_SECRET
  const callback = env.SEMI_REDIRECT_URI
  const enabled = Boolean(client && secret && callback)
  if ((client || secret || callback) && !enabled) throw new Error('Incomplete Semi OAuth configuration')
  const issuer = new URL(env.SEMI_ISSUER || 'https://api.semi.im')
  const frontend = new URL(env.SEMI_FRONTEND_URL || 'https://www.semi.im')
  const callbackPath = '/auth/semi/callback'
  if (enabled && ([issuer, frontend, new URL(callback)].some(url =>
    url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) ||
    new URL(callback).pathname !== prefix + callbackPath)) throw new Error('Invalid Semi OAuth URLs')

  const attempts = new Map()
  const sessions = new Map()
  const timer = setInterval(() => {
    for (const entries of [attempts, sessions]) {
      for (const [id, entry] of entries) if (entry.expires <= Date.now()) entries.delete(id)
    }
  }, 60000)
  timer.unref()
  const home = prefix + '/'
  const retry = '<p><a href="' + home + '">返回商店</a></p>'

  function panel(req) {
    if (!enabled) return ''
    const session = sessions.get(readCookie(req, 'semi-session'))
    if (session && session.expires > Date.now()) return '<p>Semi 登录账号：' + escape(session.handle || session.sub) +
      '</p><form method="post" action="' + prefix + '/auth/semi/logout"><button>退出 Semi 登录</button></form>'
    return '<p><a href="' + prefix + '/auth/semi/start">使用 Semi 登录</a></p>'
  }

  async function handle(req, res, url) {
    const path = url.pathname
    if (!enabled) return page(res, 503, '<p>Semi 登录尚未配置。</p>' + retry)
    const redirect = (location, cookies) => {
      res.writeHead(303, { location, 'set-cookie': cookies, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      res.end()
    }
    if (req.method === 'GET' && path === '/auth/semi/start') {
      const browser = random()
      const state = random()
      const verifier = random()
      attempts.delete(readCookie(req, 'semi-attempt'))
      attempts.set(browser, { state, verifier, expires: Date.now() + 600000 })
      const target = new URL('/oauth/authorize', frontend)
      target.search = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: 'code',
        scope: 'openid profile', state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url') })
      return redirect(target.href, cookie('semi-attempt', browser, 600))
    }
    if (req.method === 'POST' && path === '/auth/semi/logout') {
      if (req.headers.origin !== new URL(callback).origin) return page(res, 403, retry)
      sessions.delete(readCookie(req, 'semi-session'))
      return redirect(home, cookie('semi-session', '', 0))
    }
    if (req.method !== 'GET' || path !== callbackPath) return page(res, 404, retry)
    res.setHeader('referrer-policy', 'no-referrer')
    const browser = readCookie(req, 'semi-attempt')
    const attempt = attempts.get(browser)
    const params = url.searchParams
    if (!attempt || attempt.expires <= Date.now() || params.getAll('state').length !== 1 ||
        params.get('state') !== attempt.state) return page(res, 400, '<p>登录请求已失效，请重新登录。</p>' + retry)
    attempts.delete(browser)
    res.setHeader('set-cookie', cookie('semi-attempt', '', 0))
    if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code'))
      return page(res, 400, '<p>Semi 授权未完成。</p>' + retry)
    try {
      const options = { redirect: 'error', signal: AbortSignal.timeout(10000) }
      const response = await fetch(new URL('/oauth/token', issuer), { ...options, method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: client, client_secret: secret,
          code: params.get('code'), code_verifier: attempt.verifier, redirect_uri: callback }) })
      if (!response.ok) throw new Error()
      const token = await response.json()
      if (token.token_type !== 'Bearer' || typeof token.access_token !== 'string' || !token.access_token) throw new Error()
      const info = await fetch(new URL('/oauth/userinfo', issuer), { ...options, headers: { authorization: 'Bearer ' + token.access_token } })
      if (!info.ok) throw new Error()
      const user = await info.json()
      const sub = typeof user.sub === 'string' ? user.sub.trim() : Number.isSafeInteger(user.sub) ? String(user.sub) : ''
      if (!sub) throw new Error()
      const id = random()
      sessions.delete(readCookie(req, 'semi-session'))
      sessions.set(id, { issuer: issuer.origin, sub, handle: typeof user.handle === 'string' && user.handle, expires: Date.now() + 3600000 })
      return redirect(home, [cookie('semi-attempt', '', 0), cookie('semi-session', id, 3600)])
    } catch {
      return page(res, 502, '<p>未能完成 Semi 登录，请重新发起授权。</p>' + retry)
    }
  }
  return { panel, handle }
}
