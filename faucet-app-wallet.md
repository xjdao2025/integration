# 应用钱包与定额领取

适用于有服务端的第三方应用。以下接口随 Rice 的 faucet_apps 迁移和相应后端版本提供。每个应用使用一个专用业务钱包、一种现有积分资产和独立的服务端凭证。领取规则以应用和稳定 Rice 用户 ID 为单位，终身一次。

## 谁授权发放

Point Demo Faucet 的所有者是 `jiangplus.web5.xjdao.net`。所有者通过 Rice 会话登记活动，同时同意从自己的 DEMO 默认钱包一次性拨出 1,000 DEMO。此后每笔 10 DEMO 从 Faucet 的独立钱包扣除。按这个预算，最多可向 100 个不同的 Rice 账号各发一次。

| 操作 | 授权依据 | 权限范围 |
| --- | --- | --- |
| 登记、预拨预算、轮换凭证或停止活动 | 所有者的 Rice 会话 | 所有者管理自己登记的 Faucet |
| 向领取人发放积分 | Faucet 服务端出示该应用的凭证 | 仅可按登记的资产、单人额度和预算从本应用钱包发放 |
| 确认领取人 | 服务端从可信会话或账号绑定取得 Rice 用户 ID | 确定入账账号和去重依据。领取人的登录不授予应用扣款权 |

## 所有者登记并拨款

先向所有者在该资产下的默认钱包准备预算。所有者使用自己的 Rice 会话调用一次 POST /api/faucet-apps。线上 Point Demo Faucet 已由 `jiangplus.web5.xjdao.net` 登记。第三方在自己的 Rice 所有者会话中使用下面的请求格式，将名称替换为自己的应用名。

```http
POST /api/faucet-apps HTTP/1.1
Host: xjdao.net
Authorization: Bearer <owner-session>
Content-Type: application/json

{"name":"Point Demo Faucet","point_id":"3mzxroabg7i5s","budget":1000,"amount":10}
```

注册、创建独立钱包和从默认钱包拨款在同一数据库事务内完成。成功响应的 data 含 id、wallet_id 和 credential。保存应用 ID 与凭证到服务端密钥存储。将响应字段按下表配置到独立站的 Demo 服务端。

| 登记响应字段 | Demo 配置或用途 |
| --- | --- |
| `data.id` | 写入 `DEMO_FAUCET_APP_ID`，作为领取接口路径中的应用 ID |
| `data.credential` | 写入 `DEMO_FAUCET_APP_KEY`，仅在服务端请求领取接口时作为 Bearer 凭证发送 |
| `data.wallet_id` | 保存用于核对预拨和发放流水 |

其他应用可自行命名环境变量。其他资产和活动使用自己的 point_id、名称、正整数预算及单人额度。

同一所有者对同一资产重复登记相同名称会返回 409；可先 GET /api/faucet-apps 检查已有应用。若首次响应丢失，通过所有者接口轮换凭证恢复接入。列表包含已发放累计值 distributed。预算用尽后结束活动，即使另外向该钱包转账，已登记的发放上限仍有效。

## 第三方服务端发放

从可信的账号绑定取得领取人的 Rice 用户 ID。Point Demo 在 xjdao 登录页恢复会话后，由 rice-front 服务端向 GET /api/users/me 查询 ID。主站向固定的独立站回调 POST 有效期 60 秒的签名身份票据；独立站核对发起浏览器的随机 state 后设置自己的短期会话，并在独立站完成领取。两端服务使用共享的随机密钥 `DEMO_FAUCET_HANDOFF_KEY`，Rice 登录令牌只提交给主站。其他应用应先完成自己的用户与 Rice 账号的绑定。应用凭证有为指定 Rice 用户发放的权限，仅保存在服务端。

```http
POST /v1/faucet-apps/<app_id>/claims
Authorization: Bearer <app-credential>
Content-Type: application/json

{"user_id":"<rice-user-id>"}
```

200 响应示例为 `{"data":{"transaction_id":"<tx-id>","amount":10}}`。超时后用原 user_id 重试。并发或重复领取返回原交易；余额扣减、入账、领取记录和累计发放金额一起提交。新账号在预算耗尽时收到 409 budget_exhausted。凭证错误或应用停用返回 401 invalid_credential。积分支付继续使用独立的收款应用凭证。

## 所有者管理

使用所有者会话调用 POST /api/faucet-apps/<id>/rotate 立即替换凭证，返回 data.credential；部署服务端密钥后继续使用原应用 ID 和领取记录。POST /api/faucet-apps/<id>/pause 停止该应用的发放。当前版本支持终止活动，尚无恢复接口。

## 从领取到付款返回

直接体验已上线的流程只需要一个 xjdao 账号。自建应用可用同一流程验收，将入口、凭证和返回域名换成自己的配置。

1. 打开[积分商店](https://point-demo.xjdao.net/)，点击「领取 10 Demo 积分」，在 [xjdao Faucet](https://point-demo.xjdao.net/faucet) 登录。首次验收选用尚未从该应用领取过的账号，并记下其 DEMO 余额。
2. 核对领取账号，点击「领取 10 DEMO」。记录交易号，确认钱包增加 10 DEMO。重新打开独立站领取页，用同一账号再点一次。应返回相同交易号，余额仍只增加 10。应用所有者可以用列表接口核对 distributed 只增加了 10。
3. 点击「返回积分商店」，选择 10 积分纪念卡并点击「前往 Rice 付款」。商店服务端调用 `POST /v1/payment-intents`，保存外部订单号与 Rice 订单 ID 的对应关系，再把浏览器送到响应的 checkout_url。确认收银台里的付款账号就是领取账号，核对资产 DEMO、金额 10 和收款方后确认付款。
4. 点击「返回应用」。线上返回地址为 `https://point-demo.xjdao.net/return?rice_order_id=<订单ID>`。商店服务端使用 **RICE_PAYMENT_KEY** 调用 `GET /v1/payment-intents/<订单ID>`，核对本地订单、资产、收款钱包、金额、succeeded 状态和交易号。自建商店应显式配置资产和收款钱包校验。验收时确认页面显示「已付款，纪念卡已发放。」及付款交易号；付款账号余额回到领取前的数值。
5. 刷新返回页，应看到相同付款交易号；正式商店还应查交付记录，确认只有一次发货。

2026-11-29 线上验收中，两次领取均返回交易 `3n3fdwrkzlm5f`；订单 `3n3fdwtxgyg5f` 的付款交易为 `3n3fdwwhel75f`，返回独立域名后页面显示已发放。上述编号仅供对照；每次验收都应新建自己的订单。

## 托管账号代发（待实现）

这里的代发指积分始终留在原钱包，每笔发放直接从托管账号或另一应用的钱包扣除。当前 Faucet 接口只支持从本应用预拨的钱包发放，领取请求没有指定出资钱包的参数。

拟议流程由出资钱包所有者或有委托权限的管理员在 Rice 明确授权，指定执行应用、出资钱包、资产、单笔和累计限额、有效期。应用使用自己的凭证发起代发；Rice 在每次扣款时校验委托是否有效、是否已撤销，在同一事务中扣减额度并记录流水。如果业务允许预拨预算，今天即可按上面的所有者登记流程接入。
