# xjdao 第三方应用接入

[生产站打卡红包](https://point-demo.xjdao.xyz/packets) 使用真实稻米。联调请使用[测试站](https://point-demo.xjdao.net/packets)。

按需选择登录、文章分享、积分收款或发放。需要组合接入时，请先查看[接入顺序与配置清单](INDEX.md)。

| 目标 | 接入指南 |
| --- | --- |
| 使用 xjdao 账号登录 | [登记 OAuth 客户端、授权码换取身份](xjdao-oauth-login.md) |
| 使用 Semi 账号登录 | [注册 Semi 应用、配置回调与 UserInfo](semi-oauth-login.md) |
| 分享文章到乡建 DAO | [授权后调用 API 直接发布文字或文章卡片](xjdao-article-sharing.md) |
| 向用户收取积分 | [收款应用、收银台与订单核验](point-payments.md) · [支付 OpenAPI](openapi.json) |
| 从应用钱包发放积分 | [通用钱包转账、打卡红包与余款退回](faucet-app-wallet.md) |

[在线 Point Demo](https://point-demo.xjdao.net/) 可体验两种登录、[发帖与分享文章](https://point-demo.xjdao.net/#publish)、测试稻米付款和[创建打卡红包](https://point-demo.xjdao.net/packets)。自建商店可从 [Node.js 示例](demo/server.mjs) 和[运行说明](point-payments.md#7-运行当前-demo)开始。
