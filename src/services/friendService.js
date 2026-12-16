import { supabase } from '../lib/supabase.js'
import { request } from './authService.js'

// 需先執行 006_friends.sql，否則下列 RPC 與資料表都不存在。
export function sendFriendRequest(email) {
  if (!email?.trim()) throw new Error('請輸入好友的電子郵件。')
  return request(
    () => supabase.rpc('send_friend_request', { p_email: email.trim() }).single(),
    '新增好友失敗，請確認電子郵件是否正確。',
  )
}

export function respondFriendRequest(id, accept) {
  return request(
    () => supabase.rpc('respond_friend_request', { p_id: id, p_accept: accept }).single(),
    '處理好友邀請失敗。',
  )
}

export function getFriends() {
  return request(() => supabase.rpc('get_friends'), '無法讀取好友清單。')
}

export function getFriendRequests() {
  return request(() => supabase.rpc('get_friend_requests'), '無法讀取好友邀請。')
}

export function getRoomInvites() {
  return request(() => supabase.rpc('get_room_invites'), '無法讀取自習室邀請。')
}

export function inviteToRoom(roomId, friendId) {
  return request(
    () =>
      supabase
        .from('room_invites')
        .insert({ room_id: roomId, invitee_id: friendId })
        .select()
        .single(),
    '邀請失敗，請確認對方是否已是好友。',
  )
}

export function acceptRoomInvite(id) {
  return request(
    () => supabase.rpc('accept_room_invite', { p_id: id }).single(),
    '加入房間失敗。',
  )
}

export function declineRoomInvite(id) {
  return request(() => supabase.rpc('decline_room_invite', { p_id: id }), '處理邀請失敗。')
}
