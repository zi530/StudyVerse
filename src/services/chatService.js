import { supabase } from '../lib/supabase.js'
import { getSession, request } from './authService.js'

const fields = 'id,room_id,sender_id,content,created_at'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const sending = new Set()
function checkRoom(id) {
  if (!uuid.test(id)) throw new Error('請先進入有效的自習室。')
}

// 不傳送身分或時間，交由資料庫的預設值和 RLS 處理。
export async function sendMessage(roomId, content) {
  checkRoom(roomId)
  const text = content?.trim()
  if (!text) throw new Error('請輸入訊息。')
  if ([...text].length > 2000) throw new Error('訊息最多 2000 個字元。')
  if (sending.has(roomId)) throw new Error('訊息傳送中，請稍候。')
  sending.add(roomId)
  try {
    if (!(await getSession())?.user) throw new Error('請先登入。')
    return await request(
      () =>
        supabase
          .from('messages')
          .insert({ room_id: roomId, content: text })
          .select(fields)
          .single(),
      '傳送失敗，請確認網路與房間資格後再試。',
    )
  } finally {
    sending.delete(roomId)
  }
}

// 使用資料庫原始時間（含微秒）與 UUID 組合游標，避免同時發送時漏掉訊息。
export async function getMessages(roomId, { before, limit = 50 } = {}) {
  checkRoom(roomId)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error('每頁限 1 至 100 筆。')
  let query = supabase.from('messages').select(fields).eq('room_id', roomId)
  if (before) {
    const { created_at: time, id } = before
    if (
      !uuid.test(id) ||
      !/^[0-9T:.+Z-]+$/.test(time) ||
      !Number.isFinite(Date.parse(time))
    )
      throw new Error('訊息分頁位置無效。')
    query = query.or(
      `created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`,
    )
  }
  const rows = await request(
    () =>
      query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit + 1),
    '無法載入聊天紀錄，請重試。',
  )
  return {
    messages: rows.slice(0, limit).reverse(),
    hasMore: rows.length > limit,
  }
}

export function getMessageSenderProfiles(roomId) {
  checkRoom(roomId)
  return request(
    () => supabase.rpc('get_message_sender_profiles', { p_room_id: roomId }),
    '暫時無法讀取成員暱稱。',
  )
}

// 僅管理聊天室自己的頻道。舊頻道關閉時的延遲通知不得影響新房間。
let current
let sequence = 0
function debug(message) {
  if (import.meta.env.DEV) console.info('[Chat Realtime]', message)
}

export function unsubscribeMessages() {
  current?.stop()
}

export function subscribeMessages(roomId, callback, onStatus = () => {}) {
  checkRoom(roomId)
  if (current?.roomId === roomId && current.callback === callback)
    return current.stop
  unsubscribeMessages()
  let channel,
    retry,
    attempts = 0
  function detach() {
    clearTimeout(retry)
    const old = channel
    channel = null
    if (old) supabase.removeChannel(old)
  }
  function stop() {
    if (current?.stop !== stop) return
    current = null
    window.removeEventListener('online', reconnect)
    window.removeEventListener('offline', offline)
    detach()
    debug('訂閱取消')
  }
  function offline() {
    detach()
    debug('網路中斷')
    onStatus('OFFLINE')
  }
  function reconnect() {
    debug('重新連線')
    connect()
  }
  function connect() {
    detach()
    if (!navigator.onLine) return offline()
    onStatus('CONNECTING')
    const next = supabase.channel('chat:' + roomId + ':' + ++sequence)
    channel = next
    next
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: 'room_id=eq.' + roomId,
        },
        ({ new: row }) => {
          if (next !== channel || row.room_id !== roomId) return
          debug('收到 INSERT 事件')
          callback(row)
        },
      )
      .subscribe((status) => {
        if (next !== channel) return
        if (status === 'SUBSCRIBED') {
          attempts = 0
          clearTimeout(retry)
          debug('已訂閱')
          onStatus(status)
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          debug('連線錯誤 ' + status)
          onStatus(status)
          // SDK 若未自行恢復，再以遞增間隔重建聊天室頻道。
          clearTimeout(retry)
          retry = setTimeout(reconnect, Math.min(30000, 2000 * 2 ** attempts++))
        }
      })
  }
  current = { roomId, callback, stop }
  window.addEventListener('online', reconnect)
  window.addEventListener('offline', offline)
  connect()
  return stop
}
