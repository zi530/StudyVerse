import { createClient } from '@supabase/supabase-js'

// VITE_ 變數會公開給瀏覽器，只接受前端用的 Publishable Key。
const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
if (!url || !key) {
  throw new Error('缺少 VITE_SUPABASE_URL 或 VITE_SUPABASE_PUBLISHABLE_KEY')
}
if (!key.startsWith('sb_publishable_') || !/^https:\/\/[^/]+\/?$/.test(url)) {
  throw new Error('請使用 HTTPS 專案網址及 Publishable Key')
}
if (import.meta.env.DEV) console.info('[Supabase] 環境變數已載入')

// ES 模組只在首次匯入時執行，同一頁的服務共用此實例。
// 「記住我」只決定 SDK 使用的儲存區，不自行解析或複製登入憑證。
const preference = 'studyverse-tab-only'
export function setRememberMe(remember) {
  if (remember) sessionStorage.removeItem(preference)
  else sessionStorage.setItem(preference, '1')
}
function authStorage() {
  return sessionStorage.getItem(preference) ? sessionStorage : localStorage
}
export const supabase = createClient(url, key, {
  auth: {
    storage: {
      getItem: (key) => authStorage().getItem(key),
      setItem: (key, value) => authStorage().setItem(key, value),
      removeItem: (key) => authStorage().removeItem(key),
    },
  },
})

if (import.meta.env.DEV) {
  console.info('[Supabase] Client 初始化成功')
  checkConnection()
}

// 讀取公開的 Auth 設定，不需登入、不讀寫自訂資料表。
async function checkConnection() {
  try {
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: key },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) {
      console.warn('[Supabase] Auth API 請求失敗，HTTP', response.status)
      return
    }
    const settings = await response.json()
    if (!settings.external) {
      console.warn('[Supabase] 回應格式不符，未確認連線')
      return
    }
    console.info('[Supabase] 雲端 Auth API 連線成功，HTTP', response.status)
  } catch {
    console.warn('[Supabase] 無法確認雲端連線，請檢查網路、網址與回應格式')
  }
}
