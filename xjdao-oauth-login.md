# 使用 xjdao 登录：第三方应用接入

**状态：已部署至 xjdao.net，独立 Point Demo 已完成线上联调。** 首版面向有服务端的 Web 应用，采用 OAuth 2.0 授权码、PKCE S256 和 UserInfo。第三方以「固定的 xjdao 环境标识 + UserInfo 的 `sub`」建立本地身份，其中 `sub` 是稳定的 Rice 用户 ID。只支持 OIDC discovery 或必须校验 ID Token 的 SDK 暂不适用。

## 登记客户端

1. 使用开发者自己的 xjdao 账号登录，从个人中心进入「OAuth 应用管理」，或打开[应用管理页](https://xjdao.net/developer/oauth)，点击「登记应用」。
2. 填写授权页上展示的应用名称，以及一个完整的 HTTPS 回调地址，例如 `https://app.example/auth/xjdao/callback`。地址不带用户名、密码、查询串或 fragment。后续授权和换码使用相同地址。
3. 识别账号（`identity`）为必选。需要显示 handle 时勾选读取公开资料（`profile`），需要代用户发帖时勾选发布公开帖子（`posts:write`）。用户登录时仍需同意应用实际请求的权限。
4. 点击「登记并生成凭证」，将 `client_id` 和一次性显示的 `client_secret` 保存到应用服务端的密钥配置，再关闭凭证。

## 管理已登记的应用

登录登记时使用的 xjdao 账号，在「我的应用」中按 Client ID 确认目标应用，再点击「管理」。列表显示回调地址和启用状态。需要管理早期由管理员登记、没有开发者归属的客户端时，请联系管理员。

| 操作 | 对接入方的影响 |
| --- | --- |
| 保存设置 | 更新 HTTPS 回调地址和可申请权限。同步修改应用服务端的回调配置，并用新地址重新发起授权。增加权限后，用户须同意新的 scope。已签发令牌若包含被移除的权限，调用时会被拒绝。 |
| 轮换密钥 | 确认后旧密钥立即失效。保存一次性显示的新密钥，更新所有服务实例用于换码的配置。Client ID 保持不变。 |
| 停用应用 | 确认后停止该客户端的授权、换码和令牌使用。列表保留已停用记录，自助管理页不提供重新启用操作。 |

## 登录流程

| 步骤 | 接口与校验 |
| --- | --- |
| 发起授权 | 商户服务端生成独立的随机 `state` 和 PKCE verifier，绑定到当前浏览器的短期会话。浏览器前往 rice-front 的 `GET /oauth/authorize`，携带 `client_id`、已登记的 `redirect_uri`、`response_type=code`、`scope=identity profile`、`state`、`code_challenge_method=S256` 及 `code_challenge`。challenge 是 verifier 的 SHA-256 摘要经无填充 base64url 编码的结果。仅需账号 ID 时可只申请 `identity`。 |
| 登录并决定 | rice-front 展示经 Rice 核验的应用、账号和权限。未登录用户先登录 xjdao，再返回授权页。同意则回调携带 `code` 和原 `state`，拒绝则返回 `error=access_denied` 和原 `state`。非法请求在 xjdao 本站报错。 |
| 服务端换码 | 先验证回调的 state 与当前浏览器的发起记录相符、未过期且只消费一次。随后向 Rice 的 `POST /api/oauth/token` 提交表单字段 `grant_type=authorization_code`、`client_id`、`client_secret`、`code`、`redirect_uri` 和 `code_verifier`。授权码有效期 60 秒。成功响应含 `access_token`、`token_type=Bearer`、`expires_in=900` 和 `scope`。 |
| 读取身份 | 服务端向 Rice 的 `GET /api/oauth/userinfo` 发送 `Authorization: Bearer <access_token>`。响应示例为 `{"sub":"<rice-user-id>","handle":"<xjdao-handle>"}`。只授权 identity 时仅返回 sub。商户建立自己的会话，按固定环境和 sub 识别用户。 |

收到 `invalid_client` 时核对客户端状态和密钥。收到 `invalid_grant`、回调重复或换码超时时，从新的授权请求重新开始。仅授权身份权限时，访问令牌只能读取 UserInfo。如需直接发帖，可让用户在同一次登录授权中同意 `posts:write`。服务端换码后检查返回的 `scope`，再按[直接发布指南](xjdao-article-sharing.md)调用发布接口。支付、Faucet 发放继续使用各自的业务凭证。

## 在独立 Point Demo 启用

Point Demo 在一次登录中请求 `identity profile posts:write`，请为其客户端登记这三项权限。仅需登录的第三方应用可只请求 `identity`。向 Point Demo 服务端注入以下变量，再从商店首页点击「使用 xjdao 登录」。

| 变量 | 用途 |
| --- | --- |
| `XJDAO_FRONTEND_ORIGIN` | 浏览器授权页所在的 HTTPS origin |
| `XJDAO_API_ORIGIN` | 换码和 UserInfo 的 HTTPS origin，也是此 Demo 用于区分身份来源的值。两项 origin 均默认使用 `https://xjdao.net`。 |
| `XJDAO_CLIENT_ID`、`XJDAO_CLIENT_SECRET` | 该环境的独立 xjdao 客户端凭证，仅服务端读取 |
| `XJDAO_REDIRECT_URI` | 已登记的完整回调，如 `https://point-demo.xjdao.net/auth/xjdao/callback` |

Demo 的 xjdao 与 Semi 登录分别保存状态和会话。验收时确认同意后返回商店并显示当前 xjdao handle，退出后再次授权可切换账号；拒绝授权或 state 不匹配时不会建立新会话。[Demo 服务端实现](demo/server.mjs)

## 线上验收

2026-11-29，从独立商店发起「使用 xjdao 登录」，以测试账号完成 xjdao 登录并同意授权。浏览器返回商店首页，账号显示正确，刷新后仍保持登录。退出商店会话后再次发起授权并选择拒绝，返回商店时未建立新会话。[体验 Point Demo](https://point-demo.xjdao.net/)
