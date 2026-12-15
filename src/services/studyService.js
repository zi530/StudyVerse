import { supabase } from '../lib/supabase.js'
import { getCurrentUser, request } from './authService.js'

async function myId() {
  const user = await getCurrentUser()
  if (!user) throw new Error('請先登入。')
  return user.id
}

// 最終以資料庫唯一限制處理多分頁競爭，前端另擋連按。
let starting = false
export async function startStudySession(subject, roomId = null) {
  if (!subject?.trim()) throw new Error('請選擇學習科目。')
  if (starting) throw new Error('正在建立專注紀錄。')
  starting = true
  try {
    await myId()
    return await request(
      () =>
        supabase
          .from('study_sessions')
          .insert({ subject: subject.trim(), room_id: roomId })
          .select()
          .single(),
      '未能開始，請檢查網路或恢復尚未結束的專注。',
    )
  } finally {
    starting = false
  }
}

export async function getActiveStudySession() {
  const id = await myId()
  return request(
    () =>
      supabase
        .from('study_sessions')
        .select()
        .eq('user_id', id)
        .eq('status', 'active')
        .maybeSingle(),
    '無法讀取未完成的專注。',
  )
}

// 由伺服器在同一交易內決定結束時間、檢查所有權和狀態。
async function finish(id, seconds, status) {
  if (
    !id ||
    !Number.isInteger(seconds) ||
    seconds < 0 ||
    (status === 'completed' && !seconds)
  )
    throw new Error('請至少專注一秒。')
  await myId()
  return request(
    () =>
      supabase
        .rpc('finish_study_session', {
          p_id: id,
          p_seconds: seconds,
          p_status: status,
        })
        .single(),
    '尚未確認寫入，請重試。若其他裝置已結束，請重新整理。',
  )
}
export function completeStudySession(sessionId, durationSeconds) {
  return finish(sessionId, durationSeconds, 'completed')
}
export function cancelStudySession(sessionId) {
  return finish(sessionId, 0, 'cancelled')
}

// 日期以臺北時間 YYYY-MM-DD 傳入，from 含起日，until 不含迄日。
export async function getStudyRecords({
  from,
  until,
  subject,
  offset = 0,
  limit = 50,
} = {}) {
  const id = await myId()
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 500 ||
    !Number.isInteger(offset) ||
    offset < 0
  )
    throw new Error('分頁範圍不正確。')
  let query = supabase
    .from('study_sessions')
    .select()
    .eq('user_id', id)
    .eq('status', 'completed')
  if (subject) query = query.eq('subject', subject)
  if (from) query = query.gte('ended_at', from + 'T00:00:00+08:00')
  if (until) query = query.lt('ended_at', until + 'T00:00:00+08:00')
  return request(
    () =>
      query
        .order('ended_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1),
    '無法取得學習紀錄。',
  )
}

export async function getStudyStatistics({
  from = null,
  until = null,
  subject = null,
} = {}) {
  await myId()
  return request(
    () =>
      supabase.rpc('get_study_statistics', {
        p_from: from,
        p_until: until,
        p_subject: subject,
      }),
    '無法取得學習統計，請確認已執行 004 SQL。',
  )
}
export async function getTodayStudyTime() {
  return (await getStudyStatistics()).todaySeconds
}
export async function getWeeklyStudyTime() {
  return (await getStudyStatistics()).weeklySeconds
}
export async function getTotalStudyTime() {
  return (await getStudyStatistics()).totalSeconds
}
