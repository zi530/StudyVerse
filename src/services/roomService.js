import { supabase } from '../lib/supabase.js'
import { getSession, request } from './authService.js'

// 身分只取自 SDK。資料庫仍由 RLS 及 join_room 控制權限。
async function myId() {
  const session = await getSession()
  if (!session?.user) throw new Error('請先登入。')
  return session.user.id
}

export async function createRoom({ name, subject, is_private = false }) {
  if (!name?.trim()) throw new Error('請輸入自習室名稱。')
  // 房主、代碼與房主的成員紀錄交給資料庫預設值和 Trigger。
  return request(
    () =>
      supabase
        .from('rooms')
        .insert({
          name: name.trim(),
          subject: subject?.trim() || '自由自習',
          is_private,
        })
        .select()
        .single(),
    '建立失敗，請重新整理房間清單後再試。',
  )
}

export async function joinRoom(code) {
  if (!code?.trim()) throw new Error('請輸入房間代碼。')
  return request(
    () => supabase.rpc('join_room', { p_code: code.trim() }),
    '無法加入，請確認代碼是否正確或房間是否已滿。',
  )
}

export async function getRooms() {
  const id = await myId()
  // 非成員可能看不到成員名單，不能把空結果當成房間人數。
  const [rooms, memberships] = await Promise.all([
    request(
      () =>
        supabase
          .from('rooms')
          .select('*')
          .order('created_at', { ascending: false }),
      '讀取自習室失敗。',
    ),
    request(
      () =>
        supabase.from('room_members').select('room_id,role').eq('user_id', id),
      '讀取我的成員資格失敗。',
    ),
  ])
  const roles = new Map(memberships.map((m) => [m.room_id, m.role]))
  return rooms.map((room) => ({ ...room, myRole: roles.get(room.id) }))
}

export function getRoomMembers(roomId) {
  return request(
    () =>
      supabase
        .from('room_members')
        .select('user_id,role,focus_status,joined_at')
        .eq('room_id', roomId)
        .order('joined_at'),
    '無法取得成員名單。',
  )
}

export async function leaveRoom(roomId) {
  const id = await myId()
  const rows = await request(
    () =>
      supabase
        .from('room_members')
        .delete()
        .eq('room_id', roomId)
        .eq('user_id', id)
        .eq('role', 'member')
        .select('room_id'),
    '退出房間失敗。',
  )
  if (!rows.length) throw new Error('未退出房間，請確認成員資格。')
}

export async function updateFocusStatus(roomId, status) {
  if (!['idle', 'focus', 'break'].includes(status))
    throw new Error('專注狀態不正確。')
  const id = await myId()
  return request(
    () =>
      supabase
        .from('room_members')
        .update({ focus_status: status })
        .eq('room_id', roomId)
        .eq('user_id', id)
        .select('focus_status')
        .single(),
    '無法更新專注狀態，請確認成員資格。',
  )
}

// 有啟用 Postgres Changes 時即時更新，另以定期重讀補足刪除與斷線。
export function watchMembers(roomId, refresh) {
  const channel = supabase
    .channel('members:' + roomId)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'room_members',
        filter: 'room_id=eq.' + roomId,
      },
      refresh,
    )
    .subscribe()
  const timer = setInterval(() => {
    if (!document.hidden) refresh()
  }, 15000)
  return () => {
    clearInterval(timer)
    supabase.removeChannel(channel)
  }
}
