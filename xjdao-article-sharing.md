# 从第三方应用直接发布到 xjdao

用户在你的应用点击「发布到 xjdao」，你的服务端调用 `POST https://xjdao.net/v1/posts`。成功后在应用内展示「查看帖子」。支持公开文字帖和文章链接卡片。

## 开通与授权

1. 在[开发者登记页](https://xjdao.net/developer/oauth)登记 HTTPS 回调并勾选「代用户发布公开帖子」，以申请 `posts:write`。已有登录客户端也需要开通此权限。
2. 按[xjdao 登录指南](xjdao-oauth-login.md)发起授权码 + PKCE S256 流程。需要登录、显示 handle 并发帖的应用可在首次登录时一次请求 `scope=identity profile posts:write`。已有会话可直接复用含 `posts:write` 的有效令牌。若旧令牌仅有登录权限，在用户启用发布时发起新的授权请求，把发帖权限加入所需的 scope。用户在 xjdao 同意「发布公开帖子」，回到你的应用。
3. 在服务端完成换码，确认返回的 `scope` 含 `posts:write`。把访问令牌和有效期绑定到该用户的本地会话。作者由令牌确定。令牌签发有效期 900 秒，收到 401 时重新授权。

## 发布请求

每次新的发布操作生成一个 `Idempotency-Key`，在发送前将它与用户、内容保存在本地。相同操作的所有重试沿用原键和请求体。示例从环境变量读取当前用户的写入令牌和该操作的键。

```sh
curl -sS https://xjdao.net/v1/posts \
  -H "Authorization: Bearer $XJDAO_USER_ACCESS_TOKEN" \
  -H "Idempotency-Key: $PUBLISH_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"text":"分享一篇接入指南。","article":{"url":"https://publisher.example/articles/42","title":"社区共建周记","description":"本周活动与进展"}}'
```

| 输入 | 约定 |
| --- | --- |
| `Idempotency-Key` | 1–128 个 ASCII 字母、数字或 `._:-`，例如 UUID。作用范围是客户端和发布用户。 |
| `text` | 正文最多 300 个字素、3000 字节。纯文本帖只传此字段。 |
| `article.url` | HTTPS 文章链接，最多 2048 字节，不能带用户名密码。只分享链接时可仅传 `{"article":{"url":"…"}}`。 |
| `article.title`、`article.description` | 可选，每项最多 2048 字节。省略标题时使用 URL。 |

## 结果与重试

成功返回 HTTP 201，JSON 包含 `uri`（AT Protocol 帖子标识）、`cid`（已写入的记录版本）和 `post_url`（浏览器详情页）。商户保存三者，以 `post_url` 展示「查看帖子」。同键同内容成功重试返回原帖，详情页出现在信息流中可能稍有延迟。

| HTTP | 处理 |
| --- | --- |
| 400 / 422 | 核对幂等键、请求体和字段长度。内容未通过检查时会返回 `content_blocked`。 |
| 401 | 令牌或发布会话失效，重新授权后以同一账号和同一操作键重试。 |
| 403 | 当前用户令牌缺少 `posts:write`。检查客户端允许的权限，重新征得用户同意。 |
| 409 | 原键已绑定不同内容。核对本地记录；确实是用户新发的一帖时才使用新键。 |
| 429 / 503 或网络超时 | 稍后退避重试原操作。请求超时也可能已写入 PDS。 |

## 用 Point Demo 验收

打开[发帖 Demo](https://point-demo.xjdao.net/#publish)，点击「使用 xjdao 登录」或「使用 xjdao 授权发帖」。两个入口都会在同一次登录中申请身份、资料和发帖权限。同意后填写正文，也可附上 HTTPS 文章链接，点击「公开发布到 xjdao」。只分享文章时可留空正文。点击「查看帖子」核对作者和内容。接入时也应验证登录权限不足、原请求重试和同键更改内容的结果。
