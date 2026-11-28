# 「使用 xjdao 登录」实现方案

本文描述待开发能力。首版面向有服务端的第三方 Web 应用，以授权码、PKCE S256、客户端密钥和 UserInfo 完成登录。下列路由均为拟议接口。第三方负责生成和校验 state、保存 PKCE verifier、在服务端换码，以及建立自己的用户会话。

## 现有基础与职责

- **rice** 已能作为 Semi 的客户端完成登录，并将 PDS 会话通过一次性 ticket 交给 rice-front。新增的 Provider 应从已验证的 xjdao 会话解析用户，为第三方独立签发授权码和访问令牌。现有 ticket、PDS 凭证和 Semi token 只在原登录流程中使用。
- **rice-front** 复用登录页、Semi 回调页和既有会话恢复逻辑，新增面向用户的授权页。浏览器展示应用和权限，rice 负责最终校验和回调决策。
- Semi 的参照实现见 semi-backend 的 app/controllers/oauth_controller.rb、app/models/oauth_*.rb 和 semi-app 的 pages/oauth/authorize.client.vue。协议行为及兼容性见[现有 Semi 接入说明](./semi-oauth-login.md)。

## 实现顺序与阶段验收

| 顺序与依赖 | 负责人 | 实现内容 | 验收条件 |
| --- | --- | --- | --- |
| 1 · 确定身份与协议契约 | rice 主导，两端对齐 | 固定各环境 issuer、前端授权地址、后端端点、scope、错误格式和 UserInfo 字段。选定由 xjdao 管理的稳定账号标识作为 sub。确认首批应用能否使用 UserInfo 登录。 | 同一账号用受支持的不同登录方式得到相同 sub，修改昵称或 handle 后仍可关联原账号。两个账号的 sub 各自唯一。第三方按 issuer 与 sub 的组合识别用户。 |
| 2 · 应用登记与存储，依赖 1 | rice | 建立应用、回调 URI 白名单、允许的 scope、启停状态、用户授权、短期请求、授权码和访问令牌的数据模型。管理员可登记应用、替换密钥和停用应用。高熵密钥及随机凭证以摘要保存。 | 能为测试应用交付 client_id、client_secret 和已登记的完整回调地址。换密钥后旧密钥失效，停用应用后拒绝新的授权及换码。 |
| 3 · 授权事务，依赖 2 | rice | 提供请求校验、读取同意页信息、同意和拒绝接口。检查应用、完整回调 URI、scope、response_type=code 和 PKCE S256。将已校验参数保存在短期事务中。提交决定时验证当前会话、请求归属和防伪造请求机制。 | 同意后一次性签发绑定用户、应用、回调、scope 和 challenge 的短期 code，拒绝时返回 access_denied，两者均向已验证的回调地址原样带回 state。非法回调在本站报错。过期、重复提交或跨用户使用事务均失败。 |
| 4A · 登录与同意页，依赖 3 的接口契约 | rice-front | 新增浏览器入口 GET /oauth/authorize。展示经后端确认的应用名、当前账号和请求资料，提供同意与拒绝。未登录时保存短期请求标识，经登录页和 Semi 回调后恢复同一事务。 | 分别从已登录和未登录浏览器打开授权入口。两者均展示正确应用和账号；经 Semi 登录后返回原同意页；拒绝后回到第三方；过期请求显示重新发起登录的提示。 |
| 4B · 换码与身份查询，和 4A 并行 | rice | POST /oauth/token 验证客户端、code、redirect_uri 和 code_verifier，在事务中消费 code 并签发短期 access token。GET /oauth/userinfo 验证 Bearer token 的用途、有效期及权限，返回 sub 和已授权的字段。 | 并发兑换同一 code 仅一次成功。错误密钥、错误 verifier、其他应用兑换、回调不一致或过期 code 均失败。过期 token 无法读取资料，登录 token 无法充当 Rice/PDS 会话调用支付或发帖。 |
| 5 · 第三方联调，依赖 4A 和 4B | 两端与 Demo | 用独立 Web 应用完成授权跳转、回调、服务端换码、UserInfo 查询和本地会话创建。发布接入说明，列出各环境端点、回调登记规则、凭证配置、示例及错误处理。 | 新用户首次授权后可登录，重复登录关联原账号，切换用户后身份正确。拒绝授权或 state 校验失败时第三方不会建立会话。浏览器回调仅携带 code 和 state 或协议错误，第三方接触不到 PDS 会话。 |

## 首版范围与后续工作

1. **上线前必须完成**上述 1 至 5。先确定身份和协议，再建立客户端与授权事务；前端授权页和后端换码可按同一契约并行开发，最终以独立第三方应用走通为准。
2. **OIDC 需在第 1 步决定**。若首批应用要求通用 OIDC 客户端直接接入，则首版增加 openid scope、签名 ID Token、nonce 处理、JWKS、密钥轮换和 discovery。验收时使用目标客户端验证签名、issuer、audience、过期时间及请求携带的 nonce，并确认 discovery 的 authorization_endpoint 指向浏览器同意页。
3. **可后补**开发者自助注册和管理界面。第三方需要离线持续访问时，再一起实现刷新令牌轮换、撤销和用户授权管理。积分支付和文章分享继续使用各自的接入流程。
