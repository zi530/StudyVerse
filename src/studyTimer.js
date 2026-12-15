import * as api from './services/studyService.js'

// 個人與房間共用一個計時狀態，休息不建立學習紀錄。
const $ = (id) => document.getElementById(id)
const personal = 25 * 60
const group = 45 * 60
let owner,
  session,
  interval,
  last,
  pending,
  busy = false
let target = personal,
  elapsed = 0
const clock = (s) =>
  [Math.floor(s / 60), s % 60].map((v) => String(v).padStart(2, '0')).join(':')
const key = () => 'studyverse-focus:' + owner.id
const isGroup = () => Boolean(session?.room_id)
export function studyingIn(id) {
  return session && session.room_id === id
}

// active 的 duration_seconds 必須為零。只暫存有效毫秒，不保存離線開始時間。
function checkpoint() {
  if (!session || !owner) return
  // 不讓較舊分頁覆蓋已儲存的較長進度或待重試操作。
  const previous = readCheckpoint()
  if (
    previous?.id === session.id &&
    (previous.elapsed > elapsed || (previous.pending && !pending))
  )
    return
  const saved = { id: session.id, target, elapsed, pending }
  localStorage.setItem(key(), JSON.stringify(saved))
}
function readCheckpoint() {
  try {
    return JSON.parse(localStorage.getItem(key()))
  } catch {
    return null
  }
}
function paint() {
  const seconds = Math.max(0, target - Math.floor(elapsed / 1000))
  $('clock').textContent = clock(isGroup() ? personal : seconds)
  $('live-clock').textContent = clock(isGroup() ? seconds : group)
  $('subject').disabled = !!session
  $('timer-state').textContent = pending
    ? '尚未同步，請重試'
    : isGroup()
      ? '房間專注尚未結束'
      : target === 300
        ? '休息時間'
        : interval
          ? '專注中…'
          : session
            ? '已暫停'
            : '準備就緒'
  $('timer-start').textContent = pending
    ? '重試儲存'
    : isGroup()
      ? '繼續'
      : interval
        ? '進行中'
        : session || elapsed
          ? '繼續'
          : '開始'
  $('study-finish').hidden = !session || isGroup() || !!pending
  $('live-finish').hidden = !isGroup() || !!pending
  $('live-start').textContent =
    isGroup() && pending ? '重試儲存' : isGroup() && !interval ? '繼續' : '開始'
}

// 用單調時鐘累加，排除暫停、離線與長時間休眠。只在最後轉成整秒。
function measure() {
  if (!interval) return
  const now = performance.now()
  const delta = now - last
  last = now
  if (delta <= 5000 && navigator.onLine)
    elapsed = Math.min(target * 1000, elapsed + delta)
}
export function pause() {
  measure()
  clearInterval(interval)
  interval = null
  checkpoint()
  paint()
}
function run() {
  last = performance.now()
  interval = setInterval(() => {
    const previous = Math.floor(elapsed / 1000)
    measure()
    if (previous !== Math.floor(elapsed / 1000)) checkpoint()
    paint()
    if (elapsed >= target * 1000) {
      if (session) finish()
      else {
        pause()
        target = personal
        elapsed = 0
        paint()
        owner.notify('休息結束！')
      }
    }
  }, 250)
  paint()
}
function clear() {
  clearInterval(interval)
  interval = null
  session = null
  pending = null
  elapsed = 0
  target = personal
  paint()
}
export function detach() {
  pause()
  owner = null
  busy = false
  clear()
}

// 重新整理或跨裝置進入：僅恢復同一筆 ID 的本機進度，其他裝置從零接續。
async function restore(ctx) {
  const active = await api.getActiveStudySession()
  if (ctx !== owner || !active) return false
  if (active.user_id !== ctx.id) throw new Error('帳號已切換，請重新整理。')
  let saved = readCheckpoint()
  if (saved?.id !== active.id) saved = null
  session = active
  target = isGroup() ? group : saved?.target === 3000 ? 3000 : personal
  elapsed = Math.min(target * 1000, Math.max(0, Number(saved?.elapsed) || 0))
  pending = saved?.pending
  if (!isGroup()) $('subject').value = session.subject
  paint()
  ctx.notify(
    pending
      ? '上次未同步，請到專注計時重試。'
      : isGroup()
        ? '有未完成的房間專注，請回原房繼續或到專注計時重設。'
        : '有未完成的專注，可繼續或重設。',
  )
  return true
}
async function task(fn) {
  if (!owner || busy) return false
  const ctx = owner
  busy = true
  try {
    return await fn(ctx)
  } catch (error) {
    if (ctx === owner) ctx.notify(error.message)
    return false
  } finally {
    if (ctx === owner) busy = false
  }
}
export function attach(ctx) {
  owner = ctx
  return task(restore)
}

export function start(room = null) {
  if (pending) return finish(pending)
  return task(async (ctx) => {
    if (!navigator.onLine) throw new Error('請恢復網路後再繼續。')
    if (session && session.room_id !== (room?.id ?? null))
      throw new Error('請先結束原專注，或至專注計時按重設。')
    if (interval) {
      if (room && !session) throw new Error('請先重設休息計時器。')
      return !room || studyingIn(room.id)
    }
    if (room || target !== 300) {
      if (!session) {
        let row
        try {
          row = await api.startStudySession(
            room?.subject || $('subject').value,
            room?.id ?? null,
          )
        } catch (error) {
          if (ctx === owner && (await restore(ctx))) return false
          throw error
        }
        if (ctx !== owner || row.user_id !== ctx.id) return false
        session = row
        if (room) {
          target = group
          elapsed = 0
        }
        checkpoint()
      }
      if (room) {
        paint()
        await ctx.focus(room.id, 'focus')
        if (ctx !== owner) return false
      }
    }
    run()
    return true
  })
}

// 重試時沿用同一筆 ID、操作和秒數，資料庫確認前不發 XP 或顯示完成。
export function finish(action = 'completed') {
  return task(async (ctx) => {
    if (!session) return true
    pause()
    if (pending && pending !== action)
      throw new Error('請先按重試儲存，確認上次操作。')
    const seconds = Math.floor(elapsed / 1000)
    if (action === 'completed' && !seconds)
      throw new Error('請至少專注一秒再儲存。')
    pending = action
    checkpoint()
    paint()
    const row =
      action === 'completed'
        ? await api.completeStudySession(session.id, seconds)
        : await api.cancelStudySession(session.id)
    if (
      ctx !== owner ||
      row.user_id !== ctx.id ||
      row.id !== session.id ||
      row.status !== action
    )
      return false
    if (readCheckpoint()?.id === session.id) localStorage.removeItem(key())
    clear()
    ctx.saved(row)
    if (row.room_id) {
      try {
        await ctx.focus(row.room_id, 'idle')
      } catch {
        if (ctx === owner) ctx.notify('紀錄已儲存，房間狀態同步失敗。')
      }
    }
    return true
  })
}
export async function reset(minutes) {
  const ctx = owner
  if (!ctx || busy) return
  const next = minutes ? minutes * 60 : isGroup() ? personal : target
  if (session && !(await finish('cancelled'))) return
  if (ctx !== owner) return
  clear()
  target = next
  paint()
}
// 其他分頁已完成或取消時，停止此分頁的舊計時，重新查詢雲端。
window.addEventListener('storage', (event) => {
  if (
    !owner ||
    !session ||
    event.key !== key() ||
    event.newValue !== null ||
    busy
  )
    return
  clear()
  owner.refresh()
})
window.addEventListener('pagehide', pause)
window.addEventListener('offline', () => {
  if (interval) {
    pause()
    owner?.notify('網路中斷，計時已暫停。恢復連線後請按繼續。')
  }
})
if (import.meta.hot) import.meta.hot.dispose(detach)
