# Semi OAuth 登录接入指南

面向需要“使用 Semi 登录”的第三方 Web 应用及开发 agent。采用 **Authorization Code + PKCE S256 + 服务端 client secret**。第三方把浏览器送到 Semi 的同意页，在自己的服务端换 token、读取 UserInfo，再建立自己的登录会话。

本文按本地 `semi-app@95bebc8`、`semi-backend@e7d3cb2` 核对，并参考 Rice 的现有 Semi 集成。示例使用源码及现有配置中的域名。接入前核对目标环境分配的域名、回调和凭证。Point Demo 的实际部署配置与线上验收记录见文末。

## 1. 项目结构和关键入口

| 项目 | 技术与职责 | 从哪里读 |
| --- | --- | --- |
| `semi-app` | Nuxt 4、Vue、Pinia。提供登录、授权同意、应用注册和授权管理界面。Nitro 同源代理读取 Semi 的 `semi_auth_token` cookie，向后端提交用户同意或拒绝。 | `pages/oauth/authorize.client.vue`、`pages/oauth/apps.client.vue`、`pages/oauth/grants.client.vue`、`server/api/oauth/`、`server/middleware/oauth-csrf.ts` |
| `semi-backend` | Ruby 3.4.4、Rails 8、PostgreSQL。保存 OAuth 应用、授权记录、一次性授权码、访问和刷新 token。实现回调地址检查、token 签发和撤销。 | `config/routes.rb`、`app/controllers/oauth_controller.rb`、`app/models/oauth_*.rb`、`db/migrate/`、`test/controllers/oauth_controller_test.rb` |
| Rice 参考实现 | 已有的第三方接入拆分浏览器同意页与 API origin，由后端换码和查询用户信息。 | `rice/lib/rice/semi_oauth.ex`、`rice/lib/rice_web/controllers/semi_auth_controller.ex` |

开发时，前端使用仓库指定的 Node 版本、pnpm 和 `pnpm dev`，默认 3001。后端使用对应 Ruby 版本、Bundler、PostgreSQL 和 Rails，测试入口为 `bin/rails test test/controllers/oauth_controller_test.rb`。第三方接入已运行环境只需注册客户端和实现下文两条商户路由。

## 2. 注册与配置

在 Semi 登录后进入浏览器端 `/oauth/apps`，创建应用，填写应用名称、完整回调 URL，授权登录所需 scope。页面创建成功时返回 `client_id` 和 `client_secret`，将 secret 存入第三方服务端的密钥存储。确认应用处于 active 状态。

```dotenv
SEMI_FRONTEND_URL=https://www.semi.im
SEMI_ISSUER=https://api.semi.im
SEMI_CLIENT_ID=<注册返回的 client_id>
SEMI_CLIENT_SECRET=<运行时注入，服务端专用>
SEMI_REDIRECT_URI=https://merchant.example/auth/semi/callback
```

注册、浏览器授权请求、服务端换码三处使用完全相同的 `redirect_uri`，包括末尾斜杠、端口及已有查询参数。生产使用 HTTPS。当前实现支持每个应用最多 10 条回调，禁止 fragment、URL 用户信息及空白字符。生产和测试建议分别注册，回调 URL 固定配置。

| 用途 | 方法和路径 |
| --- | --- |
| 浏览器同意页 | `GET {SEMI_FRONTEND_URL}/oauth/authorize` |
| 换码或刷新 | `POST {SEMI_ISSUER}/oauth/token` |
| 用户标识与资料 | `GET {SEMI_ISSUER}/oauth/userinfo` |
| 撤销访问或刷新 token | `POST {SEMI_ISSUER}/oauth/revoke` |
| 元数据 | `GET {SEMI_ISSUER}/.well-known/openid-configuration` |

**兼容性要点。** 后端 discovery 中的 `authorization_endpoint` 指向 API 的参数检查 JSON 路由。浏览器必须显式跳到 **semi-app** 的同意页。discovery 也列出 JWKS 和 RS256，但当前 `/oauth/token` 响应没有 `id_token`， access token 通过 UserInfo 使用。接入库需支持手动配置授权 URL、`client_secret_post` 及 UserInfo 登录流程。

## 3. 第三方实现步骤

### 3.1 发起登录

提供 `GET /auth/semi/start`。服务端每次独立生成 `state` 和 PKCE verifier。将它们与当前浏览器会话关联，设置短期有效期，例如 10 分钟。若需登录后回到原页面，只存校验过的站内路径。设置 Secure、HttpOnly、SameSite=Lax 的会话 cookie，以便接收跨站顶层 GET 回调。

Node.js 示例：

```js
import { randomBytes, createHash } from 'node:crypto'

const state = randomBytes(32).toString('base64url')
const verifier = randomBytes(32).toString('base64url')
const challenge = createHash('sha256').update(verifier).digest('base64url')

// 在返回重定向前存入当前浏览器对应的服务端会话。
await saveLoginAttempt({ state, verifier, expiresAt: Date.now() + 600_000 })

const authorize = new URL('/oauth/authorize', process.env.SEMI_FRONTEND_URL)
authorize.search = new URLSearchParams({
  client_id: process.env.SEMI_CLIENT_ID,
  redirect_uri: process.env.SEMI_REDIRECT_URI,
  response_type: 'code',
  scope: 'openid profile',
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
}).toString()
// 返回 HTTP 303，Location 为 authorize.href。
```

仅需要账号标识时可请求 `openid`，需要 handle 或经验证的联系方式时加 `profile`。注册允许的 scope 还包括 `wallet` 和 `token:read`。钱包地址仅在授权 `wallet` 后由 UserInfo 提供，本文流程不依赖 `token:read`。

### 3.2 回调换码

提供注册时填写的 `GET /auth/semi/callback`。回调成功携带 `code` 和 `state`，用户拒绝携带 `error=access_denied` 和 `state`。两种结果都要先验证 `state` 属于当前浏览器、在有效期内且尚未使用。拒绝重复参数，用一次性消费的方式处理并发回调。校验通过后，拒绝场景结束登录，成功场景立即用已保存的 verifier 换码。

```js
const issuer = process.env.SEMI_ISSUER
const tokenResponse = await fetch(new URL('/oauth/token', issuer), {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: process.env.SEMI_CLIENT_ID,
    client_secret: process.env.SEMI_CLIENT_SECRET,
    code,
    redirect_uri: process.env.SEMI_REDIRECT_URI,
    code_verifier: attempt.verifier,
  }),
  redirect: 'error',
  signal: AbortSignal.timeout(8000),
})
if (!tokenResponse.ok) throw new Error('Semi 登录授权已失效或换码失败')
const token = await tokenResponse.json()
if (token.token_type !== 'Bearer' ||
    typeof token.access_token !== 'string' || !token.access_token) {
  throw new Error('Semi token 响应无效')
}
```

响应字段为 `access_token`、`token_type`、`expires_in`、`refresh_token`、`scope`。源码中授权码 60 秒有效且只能使用一次。后端在检查 verifier 和回调匹配前已经尝试消费 code，换码失败或网络超时后应重新发起授权。对用户展示可重试的提示，服务端排查使用脱敏日志，避免记录完整回调 URL 和 token。业务类错误可返回 400，UserInfo 的无效 token 会返回 401。错误体可能包含 `result`、`message`，也可能包含 `error`。

### 3.3 获取身份并建立本地会话

```js
const response = await fetch(new URL('/oauth/userinfo', issuer), {
  headers: { Authorization: 'Bearer ' + token.access_token },
  redirect: 'error',
  signal: AbortSignal.timeout(8000),
})
if (!response.ok) throw new Error('无法获取 Semi 用户信息')
const user = await response.json()
const sub = typeof user.sub === 'string'
  ? user.sub.trim()
  : Number.isSafeInteger(user.sub) ? String(user.sub) : ''
if (!sub) throw new Error('Semi UserInfo 缺少有效 sub')
// 在事务中查找或创建以 (issuer, sub) 唯一约束的外部身份映射。
// 轮换本地会话 ID，建立应用自己的登录 cookie，再跳到站内页面。
```

UserInfo 始终包含 `sub` 和 `scopes_granted`。有 `profile` 时可能得到 `handle`、`email`、`phone`、`email_verified`、`phone_verified`，联系方式可为空。以 `(issuer, sub)` 作为稳定标识。邮箱、手机号和 handle 用作资料。若需绑定已有本地账号，使用已登录状态下的显式绑定流程。

## 4. Token 生命周期

- 登录只需要一次 UserInfo 时，建立本地会话后丢弃 Semi token。浏览器只拿第三方应用自己的会话 cookie。
- 需要长期调用时，加密保存 Semi token，并按响应的 `expires_in` 处理访问 token。源码访问 token 常量为 10 年，刷新 token 为 30 天。到期或撤销以 API 实际结果为准。
- 刷新使用表单字段 `grant_type=refresh_token`、`client_id`、`client_secret`、`refresh_token`。同一授权只允许一个刷新任务在途，成功后原子替换 access 和 refresh token。旧 refresh token 被撤销后重放可能撤销该用户及应用的访问 token。刷新结果不确定时优先重新授权，避免盲目重放旧 token。
- 解除绑定或主动撤销时，服务端表单 POST `/oauth/revoke`，字段为 `client_id`、`client_secret` 和 `token`。应用内退出清除第三方本地会话。是否同时撤销 Semi 授权由产品的退出或解绑语义决定。

## 5. 给开发 agent 的交付和验收清单

1. 在目标应用实现 start 和 callback 路由、服务端登录尝试存储、外部身份映射和本地会话。配置缺失时可以先以测试桩实现开发，待应用所有者注入凭证再联调。
2. 对测试应用实际完成一次登录和一次拒绝。确认回调拿到 state，换码后通过 UserInfo 取 sub，刷新第三方页面仍然登录。
3. 覆盖错误或缺失 state、跨浏览器回调、重复回调、过期 code、错误 verifier 和不匹配的回调地址。失败后没有创建本地会话。
4. 同账号重复登录命中同一个外部身份。profile 缺失或邮箱手机号为空时，按本地产品规则处理，避免创建重复用户。
5. 核对浏览器包、地址跳转、应用日志及遥测均无 client secret 或 Semi token。回调页处理完立即离开带 code 的地址。启用长期 token 能力时再验收刷新串行化及撤销。

## Point Demo 配置与线上验证

Semi 已为独立站登记名为 `Point Demo` 的 OAuth 应用，允许 `openid profile`。浏览器从商店首页的「使用 Semi 登录」进入 `/auth/semi/start`。注册、发起授权与服务端换码使用同一个回调地址。

| 服务端配置 | Point Demo 线上取值或来源 |
| --- | --- |
| `SEMI_FRONTEND_URL` | 使用默认值 `https://www.semi.im`，浏览器在这里确认授权 |
| `SEMI_ISSUER` | 使用默认值 `https://api.semi.im`，Demo 服务端在这里换码并读取 UserInfo |
| `SEMI_CLIENT_ID`、`SEMI_CLIENT_SECRET` | 来自 Point Demo 独立客户端，由 Nomad 变量存储注入 Demo 服务端 |
| `SEMI_REDIRECT_URI` | `https://point-demo.xjdao.net/auth/semi/callback` |

自建 Demo 时，使用自己的 Semi 客户端和 HTTPS 回调地址。服务端用 PKCE S256 换码，读取 UserInfo 后建立商店会话。登录尝试在 10 分钟后失效，本地会话有效期为 1 小时。两者均保存在单进程内存中，服务重启后需要重新登录。Faucet 另行核对领取人的 Rice 账号，付款由 Rice 收银台确认。[登录实现](demo/semi.mjs) · [应用钱包指南](faucet-app-wallet.md)

**线上验收（2026-11-29）**：真实 Semi 账号 `jiangjia` 从商店首页点击「使用 Semi 登录」，在名为「Point Demo」的同意页确认身份和个人资料授权。浏览器经已登记的回调返回 `https://point-demo.xjdao.net/`，首页显示「Semi 登录账号：jiangjia」和「退出 Semi 登录」按钮。用自己的账号复验时，应看到自己授权的账号名。[打开积分商店](https://point-demo.xjdao.net/)
