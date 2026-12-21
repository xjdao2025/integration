# 第三方应用接入索引

[生产站打卡红包](https://point-demo.xjdao.xyz/packets) 使用真实稻米。联调请使用[测试站](https://point-demo.xjdao.net/packets)。

面向需要接入 xjdao 或 Semi 登录、乡建文章分享、积分支付或 应用钱包转账的第三方应用及开发 Agent。各项能力可独立接入。若同一应用同时接入登录和支付，建议先完成自己的账号会话与订单归属，再接支付。文章分享可以并行。

**体验线上 Demo**：从[商店](https://point-demo.xjdao.net/)进入[领取页](https://point-demo.xjdao.net/faucet)，预算充足时可领 10 测试稻米，也可用已有测试余额支付 10 稻米。[领取、重复领取及付款回跳验收步骤](faucet-app-wallet.md#从领取到付款返回)

Point Demo 已接入独立 Semi OAuth 客户端，使用 `openid profile`，回调为 `https://point-demo.xjdao.net/auth/semi/callback`。2026-11-29 已用真实账号验证授权后返回商店首页并显示当前账号。[Point Demo 配置与线上验证](semi-oauth-login.md#point-demo-配置与线上验证)

在[发帖 Demo](https://point-demo.xjdao.net/#publish) 中使用 xjdao 登录时，一次申请 `identity profile posts:write`。同意后即可填写正文或 HTTPS 文章链接，公开发布并查看帖子。

## 接入顺序

| 顺序 | 能力与入口 | 开始前准备 | 完成标志 |
| --- | --- | --- | --- |
| 1 · 使用 xjdao 身份 | [xjdao OAuth 登录](xjdao-oauth-login.md) | 在[OAuth 应用管理页](https://xjdao.net/developer/oauth)登记 HTTPS 回调及 scope，配置独立客户端凭证。登记者可在同页修改回调和权限、轮换密钥或停用应用。 | 用户授权后返回应用，服务端通过 UserInfo 获取稳定的 Rice 用户 ID。 |
| 1 · 使用 Semi 身份 | [Semi OAuth 登录](semi-oauth-login.md) | 注册 Semi OAuth 应用，确定第三方 HTTPS 回调，准备服务端会话与外部身份映射。 | 用户通过 Semi 完成授权，第三方服务端读取 UserInfo 并建立自己的会话。 |
| 2 · 有发布需求时 | [直接发帖与分享文章](xjdao-article-sharing.md) | 登记客户端并取得用户的 `posts:write` 授权，持久化发布操作键。 | 服务端获得帖子 URI、CID 和详情地址；相同操作重试仍返回同一篇帖子。 |
| 3 · 有交易需求时 | [稻米积分支付](point-payments.md) | 注册收款应用，确认积分资产、收款钱包、测试付款人及余额。准备持久化订单、订单访问控制和幂等交付。 | 商户建单后跳转 Rice 收银台，服务端核验付款成功。回跳、刷新及后台对账并发时只交付一次。 |
| 4 · 有发放需求时 | [应用钱包与打卡红包](faucet-app-wallet.md) | 所有者钱包备足预算，领取人与 Rice 账号建立绑定。 | 同一钱包的同一业务键只扣一次。应用决定发放规则，Rice 限制预算。 |

支付依赖商户能识别订单归属。已有商户登录时可直接复用。即使商户采用 Semi 登录，用户仍在 Rice 收银台使用 Rice 会话确认付款，使用 Semi 登录的应用要代用户发布内容，还需向 xjdao 请求授权。使用 xjdao 登录的应用可在首次登录时一并申请发帖权限。

## 配置清单

### Semi OAuth 登录

| 配置 | 说明 |
| --- | --- |
| `SEMI_FRONTEND_URL` | 浏览器授权同意页的 origin，示例为 `https://www.semi.im`。浏览器打开其 `/oauth/authorize`。 |
| `SEMI_ISSUER` | 服务端换码及 UserInfo 的 origin，示例为 `https://api.semi.im`。 |
| `SEMI_CLIENT_ID`、`SEMI_CLIENT_SECRET` | 来自 Semi 应用注册。secret 注入商户服务端密钥存储。 |
| `SEMI_REDIRECT_URI` | 商户 HTTPS OAuth 回调，例如 `https://merchant.example/auth/semi/callback`。注册、发起授权和换码三处使用同一个值。 |
| Scope 与本地会话 | 一般使用 `openid profile`，按需收窄。商户保存一次性 state 和 PKCE verifier，以 `(issuer, sub)` 识别用户。 |

当前实现通过 UserInfo 建立身份，换码响应没有 `id_token`。授权页和 API 分别配置，避免把 discovery 中的后端 JSON 地址当成浏览器同意页。[OAuth 接入指南](semi-oauth-login.md)

### 发布文字或文章

向 xjdao 申请 `posts:write` 并让用户显式授权。服务端以用户访问令牌调用 `POST /v1/posts`，正文和文章卡片字段、幂等键及重试规则见[直接发布指南](xjdao-article-sharing.md)。

### 应用钱包和打卡红包

[创建测试红包](https://point-demo.xjdao.net/packets)，设置预算、每人金额和日期，在 xjdao 确认拨款后分享链接。每个红包使用独立钱包，按 Rice 用户 ID 限领一次，关闭或到期原路退回余款。

第三方先用所有者会话登记，再把返回的 `wallet_id` 和应用凭证存入服务端。用 `POST /v1/app-wallets/{wallet_id}/transfers` 发放。生产站和测试站独立。详见[通用转账 API 和验收步骤](faucet-app-wallet.md)及 [OpenAPI](openapi.json)。

### 稻米积分支付

| 配置 | 说明 |
| --- | --- |
| `RICE_API_BASE_URL` | 商户服务端建单和查单使用的 API origin，测试示例为 `https://xjdao.net`。随附 Demo 使用变量名 `RICE_URL`。 |
| `RICE_CHECKOUT_ORIGIN` | 商户后端允许跳转的 Rice 收银台 origin。 |
| `RICE_PAYMENT_KEY` | 收款应用注册后取得的凭证，仅放商户服务端密钥存储。 |
| `RICE_POINT_ID` | 应用绑定的积分资产 ID。确认目标环境实际提供该资产，稻米和 DEMO 分别核对。 |
| `RICE_PAYEE_ACCOUNT_ID` | 应用绑定的收款钱包 ID。目标环境确认返回 `payee_account_id` 后，在建单和查单时一并校验。 |
| `MERCHANT_RETURN_URL` | 在 Rice 注册的商户 HTTPS 返回地址，预留查询参数 `rice_order_id`。这个地址与 Semi OAuth 回调分别注册。 |

浏览器回跳触发服务端查单。交付以核验通过的 `succeeded` 和 `transaction_id` 为准。用户关闭收银台时，由后台查单恢复交付。可导入 [支付 OpenAPI](openapi.json) 或运行 [Node.js 参考 Demo](demo/server.mjs)。[支付接入指南](point-payments.md)

## 联调前确认

1. 分别确认 Semi、rice-front 和 Rice 的目标环境、域名与已部署能力。上述地址用于示例。
2. 凭证通过服务端密钥存储交付。先用测试账号、测试应用和测试积分验证成功、拒绝及重试场景。
3. 分别记录登录完成、打开发布页和付款核验通过三个结果。发布成功时保存返回的帖子 URI 和 CID。
