# 第三方应用接入索引

面向需要接入 Semi 登录、乡建文章分享、积分支付或 Faucet 定额发放的第三方应用及开发 Agent。各项能力可独立接入。若同一应用同时接入登录和支付，建议先完成自己的账号会话与订单归属，再接支付。文章分享可以并行。

**体验线上 Demo**：从[商店](https://point-demo.xjdao.net/)进入[领取页](https://point-demo.xjdao.net/faucet)，领取 10 DEMO，再回商店支付 10 DEMO。[领取、重复领取及付款回跳验收步骤](faucet-app-wallet.md#从领取到付款返回)

Point Demo 已接入独立 Semi OAuth 客户端，使用 `openid profile`，回调为 `https://point-demo.xjdao.net/auth/semi/callback`。2026-11-29 已用真实账号验证授权后返回商店首页并显示当前账号。[Point Demo 配置与线上验证](semi-oauth-login.md#point-demo-配置与线上验证)

## 接入顺序

| 顺序 | 能力与入口 | 开始前准备 | 完成标志 |
| --- | --- | --- | --- |
| 1 · 有账号需求时 | [Semi OAuth 登录](semi-oauth-login.md) | 注册 Semi OAuth 应用，确定第三方 HTTPS 回调，准备服务端会话与外部身份映射。 | 用户通过 Semi 完成授权，第三方服务端读取 UserInfo 并建立自己的会话。 |
| 2 · 可与其他工作并行 | [分享到乡建 DAO](xjdao-article-sharing.md) | 确定 rice-front 域名，准备公开文章标题、可选摘要及完整 HTTPS 链接。 | 用户能复制分享文本，打开 `/compose`，在乡建登录后粘贴并确认发布。 |
| 3 · 有交易需求时 | [稻米积分支付](README.md) | 注册收款应用，确认积分资产、收款钱包、测试付款人及余额。准备持久化订单、订单访问控制和幂等交付。 | 商户建单后跳转 Rice 收银台，服务端核验付款成功。回跳、刷新及后台对账并发时只交付一次。 |
| 4 · 有发放需求时 | [应用钱包与定额领取](faucet-app-wallet.md) | 所有者钱包备足预算，领取人与 Rice 账号建立绑定。 | 同一账号重复领取返回同一笔交易，发放总额受预算限制。 |

支付依赖商户能识别订单归属。已有商户登录时可直接复用。即使商户采用 Semi 登录，用户仍在 Rice 收银台使用 Rice 会话确认付款，在 rice-front 使用乡建会话确认发布。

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

### 文章分享

| 配置 | 说明 |
| --- | --- |
| rice-front origin | 例如 `https://xjdao.net`，分享按钮打开该站的 `/compose`。 |
| 文章字段 | 标题、可选摘要、公开 HTTPS URL。分享文本最长 300 个 JavaScript 字符串长度单位，优先保留完整 URL。 |

无需注册应用或配置密钥。当前流程使用剪贴板或手动复制，现有发布页没有预填参数及发布完成回调。[文章分享指南](xjdao-article-sharing.md)

### Faucet 应用钱包

Point Demo Faucet 由 `jiangplus.web5.xjdao.net` 使用自己的 Rice 会话登记并一次预拨预算。后续领取从 Faucet 独立钱包扣款，领取人登录用于确认入账账号。服务端将返回的 `data.id` 与 `data.credential` 分别配置为 `DEMO_FAUCET_APP_ID` 和 `DEMO_FAUCET_APP_KEY`。线上活动使用 DEMO 资产 `3mzxroabg7i5s`，预算 1,000，每个 Rice 用户 ID 限领一次 10。自建应用使用自己的凭证、预算和受信任的领取人账号绑定。[登记请求、凭证轮换与领取 API](faucet-app-wallet.md)

### 稻米积分支付

| 配置 | 说明 |
| --- | --- |
| `RICE_API_BASE_URL` | 商户服务端建单和查单使用的 API origin，测试示例为 `https://xjdao.net`。随附 Demo 使用变量名 `RICE_URL`。 |
| `RICE_CHECKOUT_ORIGIN` | 商户后端允许跳转的 Rice 收银台 origin。 |
| `RICE_PAYMENT_KEY` | 收款应用注册后取得的凭证，仅放商户服务端密钥存储。 |
| `RICE_POINT_ID` | 应用绑定的积分资产 ID。确认目标环境实际提供该资产，稻米和 DEMO 分别核对。 |
| `RICE_PAYEE_ACCOUNT_ID` | 应用绑定的收款钱包 ID。目标环境确认返回 `payee_account_id` 后，在建单和查单时一并校验。 |
| `MERCHANT_RETURN_URL` | 在 Rice 注册的商户 HTTPS 返回地址，预留查询参数 `rice_order_id`。这个地址与 Semi OAuth 回调分别注册。 |

浏览器回跳触发服务端查单。交付以核验通过的 `succeeded` 和 `transaction_id` 为准。用户关闭收银台时，由后台查单恢复交付。可导入 [支付 OpenAPI](openapi.json) 或运行 [Node.js 参考 Demo](demo/server.mjs)。[支付接入指南](README.md)

## 联调前确认

1. 分别确认 Semi、rice-front 和 Rice 的目标环境、域名与已部署能力。上述地址用于示例。
2. 凭证通过服务端密钥存储交付。先用测试账号、测试应用和测试积分验证成功、拒绝及重试场景。
3. 分别记录登录完成、打开发布页和付款核验通过三个结果。当前文章分享流程无法由第三方确认发帖结果。

## 待实现方案

[托管账号代发](faucet-app-wallet.md#托管账号代发待实现)拟支持由出资钱包管理员授权指定应用直接从原钱包发放，并限制资产、额度和期限。当前可接入的发放方式是向应用自有钱包预拨预算。

[「使用 xjdao 登录」实现方案](xjdao-login-implementation.md) 描述由 xjdao 向第三方应用提供登录的拟议接口、开发顺序和验收条件。当前可接入的「使用 Semi 登录」由 Semi 提供授权服务，见上方 Semi OAuth 登录指南。
