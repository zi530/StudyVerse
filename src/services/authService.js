import { supabase } from '../lib/supabase.js'

// 只把可公開的說明交給畫面，不轉印 SDK 錯誤物件或憑證。
const messages = {
  invalid_credentials: '電子郵件或密碼不正確。',
  email_not_confirmed: '請先到信箱完成電子郵件驗證，再登入。',
  user_already_exists: '這個信箱已註冊，請直接登入。',
  email_exists: '這個信箱已註冊，請直接登入。',
  weak_password: '密碼強度不足，請使用更長且包含不同字元的密碼。',
  email_address_invalid: '請輸入有效的電子郵件。',
  signup_disabled: '目前暫停註冊。',
  over_email_send_rate_limit: '驗證信寄送次數已達限制，請稍後再試。',
  session_not_found: '登入已失效，請重新登入。',
  42501: '目前沒有權限存取這筆資料。',
  23514: '資料不符合限制，請檢查輸入值。',
}

// Auth 與資料表查詢共用相同的錯誤處理方式。
export async function request(operation, fallback, allowMissing = false) {
  try {
    const { data, error } = await operation()
    if (error) throw error
    return data
  } catch (error) {
    if (allowMissing && error.name === 'AuthSessionMissingError') return null
    if (error.status === 429) throw new Error('請求過於頻繁，請稍後再試。')
    if (
      error.name === 'AuthRetryableFetchError' ||
      /fetch|network/i.test(error.message)
    ) {
      throw new Error('連線失敗，請檢查網路後重試。')
    }
    throw new Error(messages[error.code] || fallback)
  }
}

// profiles 由資料庫 Trigger 建立。需要驗證信箱時 session 會是 null。
export function signUp(email, password, name) {
  return request(
    () =>
      supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { display_name: name.trim() },
          emailRedirectTo: new URL(
            import.meta.env.BASE_URL,
            window.location.origin,
          ).href,
        },
      }),
    '註冊失敗，請檢查信箱及密碼或稍後重試。',
  )
}

export function signIn(email, password) {
  return request(
    () => supabase.auth.signInWithPassword({ email: email.trim(), password }),
    '登入失敗，請檢查電子郵件和密碼。',
  )
}

export async function signOut() {
  await request(
    () => supabase.auth.signOut({ scope: 'local' }),
    '登出失敗，請稍後再試。',
  )
}

export async function getCurrentUser() {
  const data = await request(
    () => supabase.auth.getUser(),
    '無法確認登入身分，請重新登入。',
    true,
  )
  return data?.user ?? null
}

export async function getSession() {
  const data = await request(
    () => supabase.auth.getSession(),
    '無法恢復登入狀態，請重新登入。',
  )
  return data.session
}

// 相同回呼只註冊一次。回呼中不要等待其他 Auth 呼叫。
const listeners = new Map()
export function onAuthStateChange(callback) {
  if (listeners.has(callback)) return listeners.get(callback)
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange(callback)
  function unsubscribe() {
    subscription.unsubscribe()
    listeners.delete(callback)
  }
  listeners.set(callback, unsubscribe)
  return unsubscribe
}
