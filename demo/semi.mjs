import { createHash, randomBytes } from 'node:crypto'

const random = () => randomBytes(32).toString('base64url')

export function merchantLogin({ prefix, cookie, readCookie, escape, page }, provider) {
  const { slug, label, client, secret, callback, frontendUrl, issuerUrl, apiPrefix, scope } = provider
  const route = '/auth/' + slug
  const attemptCookie = slug + '-attempt'
  const sessionCookie = slug + '-session'
  const enabled = Boolean(client && secret && callback)
  if ((client || secret || callback) && !enabled) throw new Error('Incomplete OAuth configuration for ' + slug)
  const issuer = new URL(issuerUrl)
  const frontend = new URL(frontendUrl)
  const callbackPath = route + '/callback'
  if (enabled && ([issuer, frontend, new URL(callback)].some(url =>
    url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) ||
    new URL(callback).pathname !== prefix + callbackPath)) throw new Error('Invalid OAuth URLs for ' + slug)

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
    const session = sessions.get(readCookie(req, sessionCookie))
    let publish = ''
    if (slug === 'xjdao' && session && session.expires > Date.now()) {
      publish = session.writeUntil > Date.now()
        ? '<p>分享文章：Point Demo 第三方接入示例</p><form method="post" action="' + prefix + route +
          '/publish"><input type="hidden" name="key" value="' + random() + '"><button>发布示例文章到 xjdao</button></form>'
        : '<p><a href="' + prefix + route + '/start?publish=1">授权发布公开帖子</a></p>'
    }
    if (session && session.expires > Date.now()) return '<p>' + label + ' 登录账号：' + escape(session.handle || session.sub) +
      '</p><form method="post" action="' + prefix + route + '/logout"><button>退出 ' + label + ' 登录</button></form>' + publish
    return '<p><a href="' + prefix + route + '/start">使用 ' + label + ' 登录</a></p>'
  }

  async function handle(req, res, url) {
    const path = url.pathname
    if (!enabled) return page(res, 503, '<p>' + label + ' 登录尚未配置。</p>' + retry)
    const redirect = (location, cookies) => {
      res.writeHead(303, { location, 'set-cookie': cookies, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      res.end()
    }
    if (req.method === 'GET' && path === route + '/start') {
      const browser = random()
      const state = random()
      const verifier = random()
      attempts.delete(readCookie(req, attemptCookie))
      const write = slug === 'xjdao' && url.searchParams.get('publish') === '1'
      attempts.set(browser, { state, verifier, write, expires: Date.now() + 600000 })
      const target = new URL('/oauth/authorize', frontend)
      target.search = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: 'code',
        scope: write ? scope + ' posts:write' : scope, state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url') })
      return redirect(target.href, cookie(attemptCookie, browser, 600))
    }
    if (slug === 'xjdao' && req.method === 'POST' && path === route + '/publish') {
      const session = sessions.get(readCookie(req, sessionCookie))
      if (req.headers.origin !== new URL(callback).origin || !session || !(session.writeUntil > Date.now()))
        return page(res, 403, '<p>请重新授权发布。</p>' + retry)
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 256) return page(res, 413, retry)
      }
      const key = new URLSearchParams(body).get('key')
      if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) return page(res, 400, retry)
      const response = await fetch(new URL('/v1/posts', issuer), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + session.writer, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ text: '从 Point Demo 分享文章到 xjdao。',
          article: { url: 'https://github.com/xjdao2025/integration', title: 'Point Demo 第三方接入示例' } }),
      })
      if (!response.ok) {
        if (response.status === 401) session.writeUntil = 0
        return page(res, response.status, '<p>发布未确认，请核对授权或重试本次请求。</p>' + retry)
      }
      const post = await response.json()
      const link = new URL(post.post_url)
      if (link.origin !== frontend.origin || link.pathname !== '/posts') throw new Error('帖子地址无效')
      return page(res, 200, '<p>已发布。</p><a href="' + escape(link.href) + '">查看帖子</a>' + retry)
    }
    if (req.method === 'POST' && path === route + '/logout') {
      if (req.headers.origin !== new URL(callback).origin) return page(res, 403, retry)
      sessions.delete(readCookie(req, sessionCookie))
      return redirect(home, cookie(sessionCookie, '', 0))
    }
    if (req.method !== 'GET' || path !== callbackPath) return page(res, 404, retry)
    res.setHeader('referrer-policy', 'no-referrer')
    const browser = readCookie(req, attemptCookie)
    const attempt = attempts.get(browser)
    const params = url.searchParams
    if (!attempt || attempt.expires <= Date.now() || params.getAll('state').length !== 1 ||
        params.get('state') !== attempt.state) return page(res, 400, '<p>登录请求已失效，请重新登录。</p>' + retry)
    attempts.delete(browser)
    res.setHeader('set-cookie', cookie(attemptCookie, '', 0))
    if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code'))
      return page(res, 400, '<p>' + label + ' 授权未完成。</p>' + retry)
    try {
      const options = { redirect: 'error', signal: AbortSignal.timeout(10000) }
      const response = await fetch(new URL(apiPrefix + '/token', issuer), { ...options, method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: client, client_secret: secret,
          code: params.get('code'), code_verifier: attempt.verifier, redirect_uri: callback }) })
      if (!response.ok) throw new Error()
      const token = await response.json()
      if (token.token_type !== 'Bearer' || typeof token.access_token !== 'string' || !token.access_token) throw new Error()
      const info = await fetch(new URL(apiPrefix + '/userinfo', issuer), { ...options, headers: { authorization: 'Bearer ' + token.access_token } })
      if (!info.ok) throw new Error()
      const user = await info.json()
      const sub = typeof user.sub === 'string' ? user.sub.trim() : Number.isSafeInteger(user.sub) ? String(user.sub) : ''
      if (!sub) throw new Error()
      const id = random()
      sessions.delete(readCookie(req, sessionCookie))
      const posting = attempt.write && token.scope?.split(' ').includes('posts:write')
      sessions.set(id, { writer: posting ? token.access_token : undefined, writeUntil: posting ? Date.now() + token.expires_in * 1000 : 0, issuer: issuer.origin, sub, handle: typeof user.handle === 'string' && user.handle, expires: Date.now() + 3600000 })
      return redirect(home, [cookie(attemptCookie, '', 0), cookie(sessionCookie, id, 3600)])
    } catch {
      return page(res, 502, '<p>未能完成 ' + label + ' 登录，请重新发起授权。</p>' + retry)
    }
  }
  return { panel, handle }
}

export function semiLogin(ui) {
  const env = process.env
  return merchantLogin(ui, {
    slug: 'semi', label: 'Semi', scope: 'openid profile', apiPrefix: '/oauth',
    client: env.SEMI_CLIENT_ID, secret: env.SEMI_CLIENT_SECRET, callback: env.SEMI_REDIRECT_URI,
    issuerUrl: env.SEMI_ISSUER || 'https://api.semi.im', frontendUrl: env.SEMI_FRONTEND_URL || 'https://www.semi.im',
  })
}

export function xjdaoLogin(ui) {
  const env = process.env
  return merchantLogin(ui, {
    slug: 'xjdao', label: 'xjdao', scope: 'identity profile', apiPrefix: '/api/oauth',
    client: env.XJDAO_CLIENT_ID, secret: env.XJDAO_CLIENT_SECRET, callback: env.XJDAO_REDIRECT_URI,
    issuerUrl: env.XJDAO_API_ORIGIN || 'https://xjdao.net', frontendUrl: env.XJDAO_FRONTEND_ORIGIN || 'https://xjdao.net',
  })
}
