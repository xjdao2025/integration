const link = document.getElementById('packet-link')
if (link) {
  const share = document.getElementById('packet-share')
  const copy = document.getElementById('packet-copy')
  const notice = document.getElementById('packet-notice')
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.value)
      notice.textContent = '链接已复制，可以发给朋友了。'
    } catch {
      link.focus()
      link.select()
      link.setSelectionRange(0,link.value.length)
      notice.textContent = '请长按选中的链接，选择复制。'
    }
  }
  if (navigator.share) {
    share.hidden = false
    share.onclick = async () => {
      try { await navigator.share({title:document.querySelector('h2').textContent, url:link.value}) }
      catch (err) { if (err.name !== 'AbortError') notice.textContent = '请复制链接分享。' }
    }
  }
}
