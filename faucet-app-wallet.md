# 应用钱包转账与打卡红包

[生产红包](https://point-demo.xjdao.xyz/packets) 使用真实稻米，API 基址为 `https://xjdao.xyz`。[测试红包](https://point-demo.xjdao.net/packets) 对应 `https://xjdao.net`。以下代码使用测试站，两站账号、密钥和资金独立。第三方服务端决定发放条件、金额和去重方式。Rice 校验凭证、用户、余额、有效期和幂等键并入账。收款支付密钥、OAuth 客户端密钥、用户登录令牌和应用钱包密钥各有用途，不可混用。

## 直接发一个红包

1. 打开[我发出的红包](https://point-demo.xjdao.net/packets)，用 xjdao 登录。填写名称、预算、每人金额、开始和截止日期。金额是正整数，要求整除。例如预算 100，每人 10，共 10 份。
2. 核对 xjdao 确认页的账号、余额、总额和有效期。确认后从出资人的默认稻米钱包一次性划到独立业务钱包。未确认的草稿不扣款，不能对外领取。若回跳中断，回到“我发出的红包”打开原记录核对，避免重复创建。
3. 分享红包详情中的领取链接，请勿分享拨款确认地址。拿到链接的人都能参与，需以 xjdao 账号登录并点领取。每个账号每个红包一次，发起人也可领取。链接不验证地理位置或实际出勤。
4. 从“我发出的红包”打开详情，查看已领份数，展开“关闭红包并退回余款”后确认。关闭不可撤销，系统按关闭时剩余金额原路退回。北京时间开始日 00:00 生效，截止日的次日 00:00 停止新领取。Demo 每分钟检查到期钱包，服务恢复后补试退款，网络异常时到账可能延迟。

## 所有者登记和预算授权

所有者使用自己的 Rice 登录会话调用下列接口。登记会立即转账，需事先核对金额。不要向第三方交付用户密码或长期会话。应用可以由所有者在自己的受信任环境登记后安全交付钱包凭证。代其他个人账户直接扣款不在此接口范围内。

```http
POST /api/app-wallets HTTP/1.1
Host: xjdao.net
Authorization: Bearer <owner-rice-token>
Content-Type: application/json

{"name":"checkin-2026-12","point_id":"rice","budget":100}
```

`point_id` 可填目标资产 ID 或当前稻米别名 `rice`，名称为 1–80 字节。同一所有者和资产下名称唯一。可选 `starts_at`、`expires_at` 使用 Unix 秒，开始含、结束不含。过期后接口拒绝新发放，**第三方服务必须主动调用关闭接口退回余款**。通用钱包无需设置每人金额。

成功返回 `{"data":{"id":"<app-id>","wallet_id":"<wallet-id>","credential":"<secret>"}}`。把后两项保存在服务端。路径使用钱包 ID，交易来源字段使用应用 ID。相同名称重复登记返回 409。响应丢失时先查列表，必要时轮换凭证，切勿换名称盲目重试。

## 第三方服务端发放

```http
POST /v1/app-wallets/<wallet-id>/transfers HTTP/1.1
Host: xjdao.net
Authorization: Bearer <wallet-secret>
Content-Type: application/json

{"recipient_id":"<rice-user-id>","amount":10,"idempotency_key":"claim:<rice-user-id>","memo":"打卡奖励"}
```

- `recipient_id` 是经服务端核实的 Rice 用户 ID。不要信任浏览器传入的收款人、金额或其他平台的 sub。资金进入该用户在此资产下的默认个人钱包。
- `amount`、`budget` 是 JSON 正整数，最大 9007199254740991。`memo` 为可选私有备注，最多 512 字节。
- `idempotency_key` 在单个钱包内唯一，1–128 个字符，首字符为英文字母或数字，后续还可用 `:`、`.`、`_`、`-`。红包每人一次用 `claim:<user-id>`，每日签到可用 `day:20261221:<user-id>`。不同键允许向同一用户发放多次。服务端应在请求前保存业务键和参数，重试时保持完全一致。

成功 HTTP 200 返回 `{"data":{"transaction_id":"<tx-id>","recipient_id":"<rice-user-id>","amount":10}}`。对同一钱包重复提交相同参数会返回同一交易，预算耗尽或关闭后仍可用有效凭证恢复原回执。超时或 5xx 用原键和参数重试。同键换收款人、金额或备注返回 409 `idempotency_conflict`，不可换键重发。

```js
async function disburse(userId, amount, businessKey) {
  const wallet = process.env.DEMO_WALLET_ID
  const key = process.env.DEMO_WALLET_KEY
  const r = await fetch('https://xjdao.net/v1/app-wallets/' + encodeURIComponent(wallet) + '/transfers', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({recipient_id: userId, amount, idempotency_key: businessKey})
  })
  const { data, error } = await r.json()
  if (!r.ok) throw new Error(error || String(r.status))
  if (!data.transaction_id || data.amount !== amount || data.recipient_id !== userId) throw new Error('回执不匹配')
  return data
}
```

## 管理和退款

| 身份 | 方法与路径 | 用途 |
| --- | --- | --- |
| 所有者 | GET /api/app-wallets | 本人钱包列表，不返回凭证 |
| 所有者 | POST /api/app-wallets/{wallet_id}/rotate | 轮换凭证，旧凭证立即失效 |
| 所有者 | POST /api/app-wallets/{wallet_id}/pause | 停止新发放，余款仍留在钱包 |
| 所有者 | POST /api/app-wallets/{wallet_id}/close | 关闭并退回，应用离线时也能通过此接口处理 |
| 应用 | GET /v1/app-wallets/current | 读取本凭证对应的钱包 ID、budget、distributed、refunded、active、closed 和有效期 |
| 应用 | POST /v1/app-wallets/{wallet_id}/close | 同一钱包关闭重试返回相同结果 |

管理 POST 发送空 JSON 对象。关闭返回 `{"data":{"closed":true,"refunded":30}}`，不能指定其他退款地址。剩余预算等于 budget − distributed − refunded。凭证可支配该钱包全部未发预算，请隔离不同活动的凭证并按最小预算授权。401 检查密钥和钱包，404 检查所有权，422 检查用户或参数。409 还可能表示未到开始时间、已过期、钱包停用、预算耗尽、资金不足或重复登记。错误体为 `{"error":"budget_exhausted"}` 等。

## Point Demo 实现

参考 [红包服务](demo/packets.mjs) 和 [HTTP 入口](demo/server.mjs)。Node.js 24，除[商店配置](point-payments.md#7-运行当前-demo)外，设置 `PACKET_DB` 到可持久化的私有 SQLite 路径，单实例运行。数据库包含钱包凭证，限制目录权限并加密备份。Docker 挂载 /data。运行 `node --test demo/packets.test.mjs` 测试。

两站各自的 Point Demo 与 xjdao 前端预先配置了独立的专用签名密钥 `DEMO_FAUCET_HANDOFF_KEY` 和固定域名。Demo 为每份草稿生成独立随机凭证，确认页验证草稿签名、所有者与期限，只向 Rice 传递该凭证的 SHA-256 十六进制摘要 `credential_digest`。此时登记响应的 credential 为 null，Demo 用原凭证查询钱包。该确认页和身份回跳仅适用于预配的 Point Demo，第三方使用上文所有者登记方式。

生产站仅开放红包，设置 `RICE_URL=https://xjdao.xyz`、独立的 `PACKET_DB` 和签名密钥，不配置支付凭证。生产前端构建使用 `VITE_POINT_DEMO_ENV=production`。

测试站旧入口 /faucet 使用 `DEMO_WALLET_ID` 和 `DEMO_WALLET_KEY`，每人 10 稻米，当前预算已领完。旧定额接口 /v1/faucet-apps/{id}/claims 仅兼容未切换的历史应用，旧凭证不能调用任意金额转账。迁移时保留钱包和历史回执，切换独立密钥，继续使用原 claim 键。

## 从领取到付款返回

1. 创建一个每份 10 稻米的测试红包。将链接交给另一个测试账号，打开后登录并领取，核对到账 10 稻米。
2. 再次打开原链接，确认交易号不变，余额只增加一次。关闭后核对剩余预算退回。旧活动耗尽时可用已有余额直接从第 3 步验证。
3. 点击「返回积分商店」，选择 10 稻米纪念卡并点击「前往 Rice 付款」。商店服务端调用 `POST /v1/payment-intents`，保存外部订单号与 Rice 订单 ID 的对应关系，再把浏览器送到响应的 checkout_url。确认收银台里的付款账号就是领取账号，核对资产 稻米、金额 10 和收款方后确认付款。
4. 点击「返回应用」。线上返回地址为 `https://point-demo.xjdao.net/return?rice_order_id=<订单ID>`。商店服务端使用 **RICE_PAYMENT_KEY** 调用 `GET /v1/payment-intents/<订单ID>`，核对本地订单、资产、收款钱包、金额、succeeded 状态和交易号。收款钱包在登记时核实，接口返回 `payee_account_id` 时再核对该字段。验收时确认页面显示「已付款，纪念卡已发放。」及付款交易号；付款账号余额回到领取前的数值。
5. 刷新返回页，应看到相同付款交易号；正式商店还应查交付记录，确认只有一次发货。
