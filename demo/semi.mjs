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
    if (slug === 'xjdao') {
      const form = session?.writeUntil > Date.now()
        ? '<form method="post" action="' + prefix + route + '/publish">' +
          '<input type="hidden" name="key" value="' + random() + '">' +
          '<p><label>帖子正文<br><textarea name="text" rows="4" placeholder="分享你的想法"></textarea></label></p>' +
          '<p><label>文章链接（可选）<br><input name="url" type="url" placeholder="https://"></label></p>' +
          '<button>公开发布到 xjdao</button></form>'
        : '<p><a href="' + prefix + route + '/start?publish=1">使用 xjdao 授权发帖</a></p>'
      publish = '<section id="publish"><h2>发帖 Demo</h2><p>以你的 xjdao 账号发布文字或分享文章链接。</p>' + form + '</section>'
    }
    if (session && session.expires > Date.now()) return '<p>' + label + ' 登录账号：' + escape(session.handle || session.sub) +
      '</p><form method="post" action="' + prefix + route + '/logout"><button>退出 ' + label + ' 登录</button></form>' + publish
    return '<p><a href="' + prefix + route + '/start">使用 ' + label + ' 登录</a></p>' + publish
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
      const write = slug === 'xjdao'
      const returnToPost = write && url.searchParams.get('publish') === '1'
      attempts.set(browser, { state, verifier, write, returnToPost, expires: Date.now() + 600000 })
      const target = new URL('/oauth/authorize', frontend)
      target.search = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: 'code',
        scope, state, code_challenge_method: 'S256',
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
        if (body.length > 24000) return page(res, 413, retry)
      }
      const fields = new URLSearchParams(body)
      const key = fields.get('key')
      if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) return page(res, 400, retry)
      // Previously rendered forms contain only a key and share the fixed example article.
      const legacy = !fields.has('text') && !fields.has('url')
      const text = legacy ? '从 Point Demo 分享文章到 xjdao。' : (fields.get('text') || '').trim()
      const url = (fields.get('url') || '').trim()
      if (!text && !url) return page(res, 422, '<p>请填写正文或文章链接。</p>' + retry)
      if (text && (Buffer.byteLength(text) > 3000 || Array.from(new Intl.Segmenter().segment(text)).length > 300))
        return page(res, 422, '<p>正文最多 300 个字，请缩短后重试。</p>' + retry)
      if (url) {
        let article
        try { article = new URL(url) } catch {}
        if (article?.protocol !== 'https:' || article.username || article.password || Buffer.byteLength(url) > 2048)
          return page(res, 422, '<p>请填写有效的 HTTPS 文章链接。</p>' + retry)
      }
      const article = legacy ? { url: 'https://github.com/xjdao2025/integration', title: 'Point Demo 第三方接入示例' }
        : url ? { url } : undefined
      const response = await fetch(new URL('/v1/posts', issuer), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + session.writer, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ text, article }),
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
      return redirect(attempt.returnToPost ? home + '#publish' : home, [cookie(attemptCookie, '', 0), cookie(sessionCookie, id, 3600)])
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
    slug: 'xjdao', label: 'xjdao', scope: 'identity profile posts:write', apiPrefix: '/api/oauth',
    client: env.XJDAO_CLIENT_ID, secret: env.XJDAO_CLIENT_SECRET, callback: env.XJDAO_REDIRECT_URI,
    issuerUrl: env.XJDAO_API_ORIGIN || 'https://xjdao.net', frontendUrl: env.XJDAO_FRONTEND_ORIGIN || 'https://xjdao.net',
  })
}
