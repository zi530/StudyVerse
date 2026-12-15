import { supabase } from '../lib/supabase.js'
import { getCurrentUser, request } from './authService.js'

const editable = [
  'display_name',
  'avatar_url',
  'bio',
  'subject',
  'daily_goal_minutes',
  'weekly_goal_minutes',
]

// 以 Auth 伺服器確認身分，並由 RLS 再檢查存取權限。
async function ownProfile(changes, expectedId) {
  const user = await getCurrentUser()
  if (!user) throw new Error('請先登入。')
  if (expectedId && user.id !== expectedId)
    throw new Error('帳號已切換，請重新載入。')
  const profile = await request(
    () => {
      const table = supabase.from('profiles')
      const query = changes
        ? table.update(changes).eq('id', user.id).select()
        : table.select().eq('id', user.id)
      return query.maybeSingle()
    },
    changes
      ? '個人資料儲存失敗，請稍後再試。'
      : '讀取個人資料失敗，請稍後再試。',
  )
  if (!profile || profile.id !== user.id) {
    throw new Error(
      '找不到自己的個人資料，請稍後重新整理。若持續發生，請確認註冊 Trigger 與讀取權限。',
    )
  }
  return profile
}

export function getProfile() {
  return ownProfile()
}

// 僅傳送允許修改的欄位。兩種目標一律以整數分鐘傳入。
export async function updateProfile(profileData, expectedId) {
  const changes = {}
  for (const [field, value] of Object.entries(profileData ?? {})) {
    if (!editable.includes(field))
      throw new Error('包含不可修改的個人資料欄位。')
    if (field.endsWith('_minutes') && (!Number.isInteger(value) || value < 1)) {
      throw new Error('學習目標需為正整數分鐘。')
    }
    if (
      field === 'display_name' &&
      (typeof value !== 'string' || !value.trim())
    ) {
      throw new Error('請填寫顯示名稱。')
    }
    changes[field] = typeof value === 'string' ? value.trim() : value
  }
  if (!Object.keys(changes).length) throw new Error('請提供要修改的個人資料。')
  return ownProfile(changes, expectedId)
}
