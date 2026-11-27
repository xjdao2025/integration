# 第三方应用分享到乡建 DAO

适合在第三方网站的文章页上添加“分享到乡建 DAO”。当前可通过 **复制标题、摘要与文章网址，再打开 rice-front 发布页** 集成。用户在乡建 DAO 登录、粘贴、预览并确认发帖。第三方应用只需要准备文本和打开页面，无需接入 Rice API 或代用户管理会话。

基于本地 `rice` 与 `rice-front` 源码整理。示例使用 `https://xjdao.net`，上线时替换为已确认可访问的 rice-front 域名。

## 1. 实现流程

1. 读取已发布文章的标题、可选摘要和公开 HTTPS 地址。使用文章的规范 URL，去掉登录凭据、临时访问令牌或仅供站内使用的参数。不要把私有文章摘要送入分享框。
2. 生成纯文本，推荐格式为“标题、摘要、网址”，每一项独占一行。rice-front 当前按 JavaScript 字符串的 `.trim().length` 限制为 300。优先保留完整 URL，其次保留标题，最后裁剪摘要。URL 太长时使用本站公开的短路径。
3. 在文章旁展示待分享内容，提供“复制分享内容”和“打开乡建发布页”两个操作。复制应由用户主动点击。剪贴板不可用时保留可选中的文本框，允许手动复制。
4. 在新标签页打开 `<rice-front origin>/compose`，保留第三方文章页。用户未登录时会看到登录界面。登录后在帖子编辑器中粘贴分享内容，检查是否有原草稿，再确认发布。
5. 商户侧可记录“复制内容”或“打开发布页”。现有发布页没有第三方完成回调，发帖结果由用户在乡建页面查看。

## 2. 可直接使用的网页示例

将示例数据替换为应用实际的公开文章字段。模板插值时使用框架默认转义或 DOM 的 `.value` / `.textContent`。以下脚本应由文章页加载，也可放在现有客户端组件中。

```html
<section aria-label="分享到乡建 DAO">
  <label for="xjdao-share-text">分享内容</label>
  <textarea id="xjdao-share-text" rows="5" readonly></textarea>
  <button type="button" id="xjdao-copy">复制分享内容</button>
  <a href="https://xjdao.net/compose" target="_blank" rel="noopener noreferrer">
    打开乡建发布页
  </a>
  <p id="xjdao-share-status" role="status">打开发布页后，粘贴内容并确认发布。</p>
</section>

<script type="module">
  const article = {
    title: '村庄公共空间改造记录',
    summary: '整理了设计过程、现场照片和开放后的使用情况。',
    url: 'https://example.org/articles/village-public-space',
  }

  function makeShareText({ title, summary, url }) {
    const link = new URL(url)
    if (link.protocol !== 'https:' || link.username || link.password) {
      throw new Error('请使用文章的公开 HTTPS 地址。')
    }
    const address = link.href
    if (address.length > 300) throw new Error('请改用较短的公开文章地址。')

    const lines = []
    let budget = 300 - address.length
    for (const value of [title, summary]) {
      if (!value?.trim() || budget < 2) continue
      let line = ''
      for (const character of value.trim()) {
        if (line.length + character.length > budget - 1) break
        line += character
      }
      if (!line) continue
      lines.push(line.trimEnd())
      budget -= line.length + 1
    }
    return [...lines, address].join('\n')
  }

  const field = document.querySelector('#xjdao-share-text')
  const status = document.querySelector('#xjdao-share-status')
  const copy = document.querySelector('#xjdao-copy')
  try {
    field.value = makeShareText(article)
  } catch (error) {
    copy.disabled = true
    status.textContent = error.message
  }

  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(field.value)
      status.textContent = '已复制。打开乡建发布页后粘贴。'
    } catch {
      field.focus()
      field.select()
      status.textContent = '请手动复制选中的内容，再打开乡建发布页。'
    }
  })
</script>
```

移动端可以优先使用系统剪贴板，再打开同一发布页。复制失败时沿用手动复制流程。此方案交付的是**带文章地址的文本帖子**，链接是否可点击及是否渲染预览以目标环境为准。当前发布流程未提供第三方文章卡片或整篇文章导入契约。

## 3. 接口边界

| 组件 | 当前行为 |
| --- | --- |
| rice-front `/compose` | 路由只处理任务或活动的 `kind` 和对应 `editId`；没有 `text`、`url` 预填参数。帖子草稿按用户 DID 读取。 |
| Rice | 在现有发布流程中提供用户会话及 `POST /api/moderation/check` 内容检查。积分应用密钥仅用于商户支付契约，没有发帖授权。 |
| PDS | rice-front 使用用户 PDS 会话调用 `com.atproto.repo.createRecord`，写入 `app.bsky.feed.post`，返回记录 URI 和 CID。 |
| Aerox AppView | 负责帖子读取和索引，广场上的可见性可能晚于 PDS 写入。 |

给实施 agent 的约定：通过页面跳转完成当前版本的接入，避免把站内服务端函数当作对外 API，也不要让用户向第三方提交 Rice 密码、会话或 PDS JWT。若产品需要**自动预填并由用户确认**，需要 rice-front 新增并发布正式分享入口，约定输入校验、登录后恢复和草稿冲突处理。若产品需要**应用内直接发布**，需要单独确认目标 PDS 提供可供第三方使用的用户授权、写入权限及审核和索引支持；本次核对没有发现 Rice 提供这套外部发帖契约。

## 4. 联调验收

- 登录用户能复制、打开 `/compose`、粘贴、预览并发出测试帖子。未登录用户能在乡建端登录后继续。
- 中文、emoji、长摘要和长 URL 有测试样例，生成文本符合 300 长度限制，URL 完整。
- 浏览器禁用剪贴板时，用户仍能从文本框手动复制。已有草稿可由用户保留或手动合并。
- 第三方页面没有收集乡建凭证，也不会把复制、打开页面或 AppView 的索引延迟显示成发布成功。

源码核对入口：`rice-front/src/routes/compose.tsx`、`rice-front/src/features/feed/ComposePanel.tsx`、`rice-front/src/features/feed/api.ts`、`rice-front/src/lib/pds.ts` 和 `rice/lib/rice_web/router.ex`。
