import {
  sendMessage,
  getMessages,
  subscribeMessages,
  getMessageSenderProfiles,
} from './services/chatService.js'

const $ = (id) => document.getElementById(id)
const box = $('chat-messages')
const input = $('chat-input')
const send = $('chat-send')
const more = $('chat-more')
const clock = new Intl.DateTimeFormat('zh-TW', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
let chat = null

// WebSocket 與 REST 的時間字串格式可能不同，排序時保留毫秒以下的精度。
function compare(a, b) {
  const fraction = (row) =>
    (row.created_at.match(/\.(\d+)/)?.[1] || '').padEnd(6, '0')
  return (
    Date.parse(a.created_at) - Date.parse(b.created_at) ||
    Number(fraction(a)) - Number(fraction(b)) ||
    a.id.localeCompare(b.id)
  )
}

function bubble(c, row) {
  const mine = row.sender_id === c.userId
  const person = c.profiles.get(row.sender_id)
  const item = document.createElement('div')
  item.className = mine ? 'bubble me' : 'bubble'
  item.dataset.message = row.id
  const meta = document.createElement('small')
  meta.className = 'muted'
  const name =
    person?.display_name ||
    (mine
      ? '我'
      : c.members.has(row.sender_id)
        ? '成員 ' + row.sender_id.slice(0, 6)
        : '已離開的成員')
  meta.textContent = name + ' · ' + clock.format(new Date(row.created_at))
  if (/^https:\/\//i.test(person?.avatar_url)) {
    const avatar = document.createElement('img')
    avatar.alt = ''
    avatar.referrerPolicy = 'no-referrer'
    avatar.src = person.avatar_url
    avatar.onerror = () => avatar.remove()
    meta.prepend(avatar)
  }
  const body = document.createElement('div')
  body.textContent = row.content
  item.append(meta, body)
  return item
}

// 以第一則可見訊息為捲動錨點，讀舊訊息時不因補頁或新訊息跳動。
function render(c, older = false) {
  const bottom = box.scrollHeight - box.clientHeight - box.scrollTop < 40
  const top = box.getBoundingClientRect().top
  const anchor = [...box.children].find(
    (el) => el.getBoundingClientRect().bottom > top,
  )
  const position = anchor?.getBoundingClientRect().top
  const rows = [...c.rows.values()].sort(compare)
  const nodes = rows.map((row) => {
    if (!c.nodes.has(row.id)) c.nodes.set(row.id, bubble(c, row))
    return c.nodes.get(row.id)
  })
  // 一般推送只插入新節點，避免重建整段紀錄或讓螢幕閱讀器重讀。
  if (
    nodes.length &&
    box.firstElementChild !==
      c.nodes.get(box.firstElementChild?.dataset.message)
  ) {
    box.replaceChildren()
  }
  nodes.forEach((node, index) => {
    if (box.children[index] !== node)
      box.insertBefore(node, box.children[index] || null)
  })
  if (!rows.length)
    box.textContent = c.ready ? '還沒有訊息，來打聲招呼吧！' : '載入聊天紀錄中…'
  if (bottom && !older) box.scrollTop = box.scrollHeight
  else if (anchor) {
    const target = c.nodes.get(anchor.dataset.message)
    if (target) box.scrollTop += target.getBoundingClientRect().top - position
  }
  more.hidden = !c.hasMore && !c.failed
  more.disabled = c.loading
  more.textContent = c.failed
    ? '重試載入'
    : c.loading
      ? '載入中…'
      : '載入更早訊息'
}

function merge(c, rows, older = false) {
  if (chat !== c) return
  for (const row of rows) {
    if (row.room_id === c.id && !c.rows.has(row.id)) c.rows.set(row.id, row)
  }
  render(c, older)
}

// 首次進房及每次訂閱成功都對齊資料庫。補抓只以已完成的查詢為界，
// 避免剛收到的新推送或自己的 INSERT 回傳蓋過斷線期間漏掉的資料。
async function history(c, older = false) {
  if (chat !== c) return
  if (c.loading) {
    if (!older) c.pending = true
    return
  }
  c.loading = true
  c.failed = false
  render(c)
  try {
    let before = older ? c.oldest : undefined
    let newest
    const batch = []
    while (true) {
      const page = await getMessages(c.id, { before })
      if (chat !== c) return
      newest ??= page.messages.at(-1)
      batch.push(...page.messages)
      const first = page.messages[0]
      if (
        older ||
        !c.ready ||
        !page.hasMore ||
        !first ||
        (c.checkpoint && compare(first, c.checkpoint) <= 0)
      ) {
        if (older || !c.ready || !c.oldest) {
          c.oldest = first || c.oldest
          c.hasMore = page.hasMore
        }
        break
      }
      before = first
    }
    if (!older) c.checkpoint = newest || c.checkpoint
    c.ready = true
    if ($('chat-error').textContent === c.historyError)
      $('chat-error').textContent = ''
    merge(c, batch, older)
  } catch (error) {
    if (chat !== c) return
    c.failed = true
    c.retryOlder = older
    c.historyError = error.message
    $('chat-error').textContent = error.message
  } finally {
    if (chat === c) {
      c.loading = false
      render(c)
      if (c.pending) {
        c.pending = false
        history(c)
      }
    }
  }
}

// 成員名單改變才批次讀取，不逐則查 profiles。未安裝 RPC 時保留代號。
export async function updateChatMembers(room, members) {
  const c = chat
  if (!c || c.id !== room.id) return
  const ids = new Set(members.map((m) => m.user_id))
  if (
    c.loaded &&
    c.members.size === ids.size &&
    [...ids].every((id) => c.members.has(id))
  )
    return
  c.members = ids
  c.profiles.clear()
  c.nodes.clear()
  render(c)
  try {
    const people = await getMessageSenderProfiles(c.id)
    if (chat !== c || c.members !== ids) return
    c.profiles = new Map(people.map((p) => [p.user_id, p]))
    c.loaded = true
    c.nodes.clear()
    render(c)
    c.onProfiles(c.profiles)
  } catch {
    if (chat === c && c.members === ids) c.loaded = false
  }
}

export function openChat(room, userId, members, onProfiles) {
  closeChat()
  const c = {
    id: room.id,
    userId,
    rows: new Map(),
    nodes: new Map(),
    members: new Set(),
    profiles: new Map(),
    onProfiles,
  }
  chat = c
  updateChatMembers(room, members)
  c.stop = subscribeMessages(
    c.id,
    (row) => merge(c, [row]),
    (status) => {
      if (chat !== c) return
      const connected = status === 'SUBSCRIBED'
      $('chat-status').textContent = connected
        ? '即時連線中'
        : status === 'OFFLINE'
          ? '網路中斷'
          : status === 'CONNECTING'
            ? '連線中…'
            : '連線中斷，重試中…'
      if (connected) history(c)
    },
  )
  history(c)
}

export function closeChat() {
  chat?.stop()
  chat = null
  box.replaceChildren()
  input.value = ''
  send.disabled = false
  send.textContent = '送出'
  more.hidden = true
  $('chat-error').textContent = $('chat-status').textContent = ''
}

export async function sendChat() {
  const c = chat
  if (!c || send.disabled) return
  const draft = input.value
  send.disabled = true
  send.textContent = '傳送中…'
  $('chat-error').textContent = ''
  try {
    const row = await sendMessage(c.id, draft)
    if (chat !== c) return
    merge(c, [row])
    if (input.value === draft) input.value = ''
  } catch (error) {
    if (chat === c) $('chat-error').textContent = error.message
  } finally {
    if (chat === c) {
      send.disabled = false
      send.textContent = '送出'
    }
  }
}

// 固定表單只綁定一次，保留中文選字與 Shift + Enter 換行。
input.onkeydown = (event) => {
  if (
    event.key !== 'Enter' ||
    event.shiftKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return
  event.preventDefault()
  if (!event.repeat) sendChat()
}
more.onclick = () => {
  if (!chat) return
  $('chat-error').textContent = ''
  history(chat, chat.failed ? chat.retryOlder : true)
}
if (import.meta.hot) import.meta.hot.dispose(closeChat)
