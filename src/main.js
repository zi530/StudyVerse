import {
  signIn,
  signUp,
  signOut,
  getSession,
  onAuthStateChange,
} from './services/authService.js'
import { getProfile, updateProfile } from './services/profileService.js'
import { setRememberMe } from './lib/supabase.js'

// 本機展示資料與共用工具
function sticker(name, alt = '', cls = '') {
  return `<img class="sv-sticker ${cls}" src="/assets/${name}.png" alt="${alt}" loading="lazy">`
}
const defaults = {
  name: '學習者',
  goal: 240,
  xp: 0,
  streak: 0,
  furniture: { shelf: true, desk: true, lamp: true },
  records: [],
  friends: ['Amy', 'Kevin', 'Yuki'],
  rooms: [
    { name: '台大總圖靜謐自習室', type: '考試準備', people: 24 },
    { name: '清晨咖啡廳自習室', type: '英文學習', people: 16 },
    { name: '財務管理期末考準備室', type: '財務管理', people: 8 },
    { name: '深夜程式設計工作坊', type: '程式設計', people: 12 },
  ],
  challenges: [false, false, false, false, false],
  bio: '',
  subject: '財務管理',
  weeklyGoal: 15,
  challengeDate: new Date().toLocaleDateString('en-CA'),
  challengeXP: 0,
  claimedRewards: [],
}
let currentUser = null
let state = structuredClone(defaults)

// 只讀取目前 UUID 的展示進度，深拷貝避免共用陣列。
function loadProgress() {
  try {
    state = {
      ...structuredClone(defaults),
      ...JSON.parse(
        localStorage.getItem('studyverse-state:' + currentUser.id) || '{}',
      ),
    }
    state.furniture = { ...defaults.furniture, ...state.furniture }
    state.challenges = Array.isArray(state.challenges)
      ? [...state.challenges, false, false].slice(0, 5)
      : [false, false, false, false, false]
    state.claimedRewards = state.claimedRewards || []
    state.challengeXP = state.challengeXP || 0
    state.weeklyGoal = state.weeklyGoal || 15
    state.subject = state.subject || '財務管理'
    state.bio = state.bio || ''
    if (state.challengeDate !== new Date().toLocaleDateString('en-CA')) {
      state.challenges = [false, false, false, false, false]
      state.challengeDate = new Date().toLocaleDateString('en-CA')
      state.challengeXP = 0
      state.joinedRoomToday = false
      state.wateredToday = false
      state.invitedToday = false
    }
  } catch (e) {
    state = structuredClone(defaults)
  }
}
function saveProgress() {
  if (!currentUser) return
  const { name, bio, goal, weeklyGoal, subject, ...progress } = state
  localStorage.setItem(
    'studyverse-state:' + currentUser.id,
    JSON.stringify(progress),
  )
}
let duration = 25 * 60,
  remaining = duration,
  tick = null,
  liveRemaining = 45 * 60,
  liveTick = null
const $ = (id) => document.getElementById(id)
function persist() {
  saveProgress()
  renderAll()
}
function toast(msg) {
  $('toast').textContent = msg
  $('toast').classList.add('show')
  setTimeout(() => $('toast').classList.remove('show'), 2300)
}

// 導覽與頁面切換
const titles = {
  home: ['哈囉，' + state.name + '！', '準備好開始今天的專注了嗎？'],
  rooms: ['線上自習室', '找到一起努力的夥伴，讓每一次專注都不孤單。'],
  timer: ['專注計時器', '專心當下，累積每一次進步。'],
  garden: ['我的專屬花園', '每一次專注，都讓你的花園更加茂盛。'],
  community: ['好友與社群', '一起讀書，讓努力不再孤單。'],
  analytics: ['學習統計', '每一份努力，都值得被記錄。'],
  challenges: ['每日挑戰與成就', '每天進步一點點，讓努力累積成就。'],
  profile: ['個人資料', '管理你的學習檔案與專注目標。'],
  live: ['深夜專注讀書室', '與夥伴一起安靜專注。'],
}
function go(v) {
  document
    .querySelectorAll('.view')
    .forEach((x) => x.classList.remove('active'))
  $('view-' + v).classList.add('active')
  document
    .querySelectorAll('.nav')
    .forEach((x) => x.classList.toggle('active', x.dataset.view === v))
  $('page-title').textContent = (titles[v] || titles.home)[0]
  $('page-sub').textContent = (titles[v] || titles.home)[1]
  location.hash = v
  if (v === 'live') {
  }
  renderAll()
  window.scrollTo(0, 0)
}
document.querySelectorAll('.nav').forEach((a) =>
  a.addEventListener('click', (e) => {
    e.preventDefault()
    go(a.dataset.view)
  }),
)

// 專注計時與完成紀錄
function fmt(s) {
  return (
    String(Math.floor(s / 60)).padStart(2, '0') +
    ':' +
    String(s % 60).padStart(2, '0')
  )
}
function setTimer(m) {
  pauseTimer()
  duration = m * 60
  remaining = duration
  $('clock').textContent = fmt(remaining)
  $('timer-state').textContent = m === 5 ? '休息時間' : '準備就緒'
}
function startTimer() {
  if (tick) return
  $('timer-state').textContent = '專注中…'
  $('timer-start').textContent = '進行中'
  tick = setInterval(() => {
    remaining--
    $('clock').textContent = fmt(remaining)
    if (remaining <= 0) {
      pauseTimer()
      const mins = Math.round(duration / 60)
      state.records.unshift({
        subject: $('subject').value,
        minutes: mins,
        date: new Date().toLocaleString('zh-TW'),
      })
      state.xp += 15
      toast('專注完成！獲得 15 XP')
      persist()
      setTimer(25)
    }
  }, 1000)
}
function pauseTimer() {
  if (tick) {
    clearInterval(tick)
    tick = null
  }
  $('timer-state').textContent = '已暫停'
  $('timer-start').textContent = '繼續'
}
function resetTimer() {
  pauseTimer()
  remaining = duration
  $('clock').textContent = fmt(remaining)
  $('timer-state').textContent = '準備就緒'
  $('timer-start').textContent = '開始'
}

// 花園成長與家具顯示
function waterPlants() {
  state.xp += 15
  state.waterCount = (state.waterCount || 0) + 1
  state.wateredToday = true
  toast('植物喝飽水了！+15 XP')
  persist()
}
function toggleFurniture(k, val) {
  state.furniture[k] = val
  persist()
  toast(val ? '家具已擺放' : '家具已收起')
}
function renderGarden() {
  ;['shelf', 'desk'].forEach((k) => {
    $('scene-' + k).style.display = state.furniture[k] ? 'block' : 'none'
  })
  $('scene-lamp')?.remove()
  if (state.furniture.lamp) {
    const l = document.createElement('span')
    l.id = 'scene-lamp'
    l.className = 'furniture-label'
    l.style.cssText = 'right:27%;bottom:37%'
    l.innerHTML =
      '<img class="sv-sticker sm" src="/assets/lamp.png" alt=""> 暖光桌燈'
    $('scene').append(l)
  }
  ;['shelf', 'desk', 'lamp'].forEach(
    (k) => ($('f-' + k).checked = !!state.furniture[k]),
  )
  $('furniture-count').textContent =
    Object.values(state.furniture).filter(Boolean).length + ' / 3'
  $('garden-xp').textContent = state.xp.toLocaleString() + ' XP'
  $('garden-level').textContent = Math.floor(state.xp / 600) + 1
}

// 本機自習室與好友清單
function renderRooms() {
  let q = ($('room-search')?.value || '').toLowerCase(),
    f = $('room-filter')?.value || ''
  $('rooms-list').innerHTML =
    state.rooms
      .filter((r) => r.name.toLowerCase().includes(q) && (!f || r.type === f))
      .map(
        (r, i) =>
          `<div class="room between mobile-stack"><div><b>${sticker('open-book', '')} ${esc(r.name)}</b><p class="muted">${esc(r.type)}・${r.people} 人在線</p></div><button class="btn secondary" data-action="joinRoom" data-value="${esc(r.name)}">加入自習室</button></div>`,
      )
      .join('') ||
    '<div class="empty-state"><img src="/assets/night-room.png" alt=""><b>找不到符合的自習室</b><span>試試其他關鍵字，或建立一間新房間。</span></div>'
}
function joinRoom(name) {
  state.joinedRoomToday = true
  persist()
  go('live')
  $('page-sub').textContent = '已加入：' + name
  toast('已進入自習室（本機示範模式）')
}
function leaveRoom() {
  livePause()
  go('rooms')
  toast('已離開自習室')
}
function renderFriends() {
  $('friends-list').innerHTML = state.friends
    .map(
      (n, i) =>
        `<div class="friend between"><div><b>${sticker('avatar', '學習夥伴')} ${esc(n)}</b><div class="muted"> ${i === 0 ? '專注中' : '今日可一起學習'}</div></div><button class="btn secondary" data-action="inviteFriend" data-value="${esc(n)}">邀請專注</button></div>`,
    )
    .join('')
  $('friend-count').textContent = state.friends.length + ' 人'
}
function inviteFriend(n) {
  state.invitedToday = true
  persist()
  toast('已送出邀請給 ' + n + '（示範通知）')
}

// 每日挑戰、徽章與獎勵
const questDefs = [
  {
    title: '完成一段 25 分鐘專注',
    desc: '完成一段完整的專注時段，替今天揭開序幕。',
    reward: 20,
    icon: 'pomodoro',
    test: () =>
      state.records.some(
        (r) =>
          r.minutes >= 25 &&
          String(r.date).includes(new Date().toLocaleDateString('zh-TW')),
      ),
  },
  {
    title: '今日累積學習 2 小時',
    desc: '累積 120 分鐘專注時間，穩定前進。',
    reward: 40,
    icon: 'calendar',
    test: () => todayMinutes() >= 120,
  },
  {
    title: '加入一次線上自習室',
    desc: '走進共學空間，和其他學習者一起努力。',
    reward: 20,
    icon: 'open-book',
    test: () => !!state.joinedRoomToday,
  },
  {
    title: '為花園植物澆水',
    desc: '照顧你的植物，讓花園繼續成長。',
    reward: 15,
    icon: 'watering-can',
    test: () => !!state.wateredToday,
  },
  {
    title: '邀請好友一起專注',
    desc: '送出一則共學邀請，分享你的專注時光。',
    reward: 25,
    icon: 'study-friends',
    test: () => !!state.invitedToday,
  },
]
function todayMinutes() {
  const today = new Date().toLocaleDateString('zh-TW')
  return state.records
    .filter((r) => String(r.date).includes(today))
    .reduce((a, r) => a + r.minutes, 0)
}
function syncDailyChallenges() {
  questDefs.forEach((q, i) => {
    if (q.test() && !state.challenges[i]) {
      state.challenges[i] = true
      state.xp += q.reward
      state.challengeXP += q.reward
    }
  })
}
function renderChallenges() {
  syncDailyChallenges()
  saveProgress()
  const done = state.challenges.filter(Boolean).length,
    pct = Math.round((done / questDefs.length) * 100)
  $('challenge-list').innerHTML = questDefs
    .map(
      (q, i) =>
        `<div class="quest-card ${state.challenges[i] ? 'done' : ''}"><div class="quest-icon"><img src="/assets/${q.icon}.png" alt=""></div><div class="quest-copy"><b>${q.title}</b><small>${q.desc}</small></div><span class="quest-reward">${state.challenges[i] ? '已完成' : '+' + q.reward + ' XP'}</span></div>`,
    )
    .join('')
  $('challenge-progress').textContent = done + ' / ' + questDefs.length
  $('challenge-xp').textContent = state.challengeXP + ' XP'
  $('challenge-streak').textContent = state.streak + ' 天'
  $('challenge-percent').textContent = pct + '%'
  $('challenge-percent').parentElement.style.setProperty(
    '--progress',
    pct + '%',
  )
  $('challenge-bar').style.width = pct + '%'
  $('challenge-done-count').textContent = done + ' / ' + questDefs.length
  $('xp-to-next').textContent = 600 - (state.xp % 600) + ' XP'
  $('reward-wallet').textContent = state.xp + ' XP'
  renderBadges()
  renderLeaderboard()
  renderRewards()
}
function renderBadges() {
  const items = [
    ['初學者', '完成第一次專注', state.records.length >= 1, 'pomodoro'],
    ['持之以恆', '累積 5 次專注', state.records.length >= 5, 'calendar'],
    [
      '專注達人',
      '累積 10 小時專注',
      state.records.reduce((a, r) => a + r.minutes, 0) >= 600,
      'xp-star',
    ],
    ['社交學習家', '新增 3 位好友', state.friends.length >= 3, 'study-friends'],
    ['花園園丁', '為植物澆水 5 次', (state.waterCount || 0) >= 5, 'leaf-plant'],
    ['深夜學者', '完成 20 次專注', state.records.length >= 20, 'night-room'],
  ]
  $('badge-grid').innerHTML = items
    .map(
      ([n, d, ok, ic]) =>
        `<div class="badge-item ${ok ? '' : 'locked'}"><img src="/assets/${ic}.png" alt=""><b>${n}</b><small>${ok ? '已解鎖' : d}</small></div>`,
    )
    .join('')
  $('profile-badges').innerHTML = items
    .slice(0, 3)
    .map(
      ([n, d, ok, ic]) =>
        `<div class="badge-mini"><img src="/assets/${ic}.png" alt="">${n}<br><span class="muted">${ok ? '已解鎖' : '尚未解鎖'}</span></div>`,
    )
    .join('')
}
function renderLeaderboard() {
  const rows = [
    {
      name: state.name,
      minutes: state.records.reduce((a, r) => a + r.minutes, 0),
      you: true,
    },
    { name: 'Amy', minutes: 320 },
    { name: 'Kevin', minutes: 275 },
    { name: 'Yuki', minutes: 210 },
  ].sort((a, b) => b.minutes - a.minutes)
  $('leaderboard').innerHTML = rows
    .map(
      (r, i) =>
        `<div class="leader-row"><div class="leader-rank">${i + 1}</div><div><b>${esc(r.name)} ${r.you ? '<span class="tag">你</span>' : ''}</b><div class="muted">本週專注累積</div></div><strong>${r.minutes} 分鐘</strong></div>`,
    )
    .join('')
}
function renderRewards() {
  const items = [
    ['植物種子', '解鎖新的花園植物', 120, 'sprout'],
    ['花盆裝飾', '替花園增加可愛裝飾', 180, 'leaf-plant'],
    ['花園背景', '解鎖新的花園場景', 300, 'night-room'],
    ['特殊徽章', '收藏限定成就徽章', 240, 'trophy'],
  ]
  $('reward-grid').innerHTML = items
    .map(
      ([n, d, c, ic], i) =>
        `<div class="reward-item"><img src="/assets/${ic}.png" alt=""><b>${n}</b><small>${d}</small><button class="btn ${state.claimedRewards.includes(i) ? 'secondary' : ''}" ${state.claimedRewards.includes(i) || state.xp < c ? 'disabled' : ''} data-action="claimReward" data-index="${i}" data-cost="${c}">${state.claimedRewards.includes(i) ? '已兌換' : c + ' XP 兌換'}</button></div>`,
    )
    .join('')
}
function claimReward(i, c) {
  if (state.claimedRewards.includes(i) || state.xp < c) return
  state.xp -= c
  state.claimedRewards.push(i)
  persist()
  toast('獎勵兌換成功！')
}
function showChallengeTab(tab) {
  document
    .querySelectorAll('[data-challenge-tab]')
    .forEach((b) =>
      b.classList.toggle('active', b.dataset.challengeTab === tab),
    )
  document
    .querySelectorAll('.challenge-panel')
    .forEach((p) => p.classList.toggle('active', p.id === 'challenge-' + tab))
}

// 學習統計與畫面更新
function renderAnalytics() {
  let total = state.records.reduce((a, r) => a + r.minutes, 0)
  $('total-hours').textContent = total + ' 分鐘'
  $('session-count').textContent = state.records.length + ' 次'
  $('avg-session').textContent =
    (state.records.length ? Math.round(total / state.records.length) : 0) +
    ' 分鐘'
  $('analytics-xp').textContent = state.xp.toLocaleString() + ' XP'
  $('analytics-records').innerHTML =
    state.records
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${r.minutes} 分鐘・${esc(r.date)}</span></div>`,
      )
      .join('') ||
    '<div class="empty-state"><img src="/assets/open-book.png" alt=""><b>等待你的第一筆紀錄</b><span>完成專注後，學習統計會自動更新。</span></div>'
  let vals = [0, 0, 0, 0, 0, 0, 0]
  state.records.forEach((r) => {
    let d = new Date(r.date).getDay()
    vals[d] += r.minutes
  })
  $('analytics-chart').innerHTML = vals
    .map(
      (v, i) =>
        `<div class="barwrap"><div class="bar" style="height:${Math.max(5, (v / Math.max(1, ...vals)) * 125)}px"></div>${['日', '一', '二', '三', '四', '五', '六'][i]}<br>${v}</div>`,
    )
    .join('')
}
function renderRecords() {
  $('timer-records').innerHTML =
    state.records
      .slice(0, 6)
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${r.minutes} 分鐘</span></div>`,
      )
      .join('') ||
    '<div class="empty-state"><img src="/assets/pomodoro.png" alt=""><b>還沒有專注紀錄</b><span>開始第一段專注，讓努力留下足跡。</span></div>'
}

function renderAll() {
  let mins = todayMinutes(),
    level = Math.floor(state.xp / 600) + 1,
    levelXP = state.xp % 600,
    pct = Math.min(100, Math.round((mins / state.goal) * 100))
  $('user-name').textContent = state.name
  $('level').textContent = level
  $('xp-home').textContent = state.xp.toLocaleString() + ' XP'
  $('today-hours').textContent = mins + ' 分鐘'
  $('goal-percent').textContent = pct + '%'
  $('goal-bar').style.width = pct + '%'
  $('streak').textContent = state.streak + ' 天'
  $('plant-progress').style.width = levelXP / 6 + '%'
  $('plant-xp').textContent = levelXP + ' / 600 XP'
  $('profile-name').value = state.name
  $('profile-bio').value = state.bio || ''
  $('daily-goal').value = state.goal
  $('weekly-goal').value = state.weeklyGoal || 15
  $('profile-subject').value = state.subject || '財務管理'
  $('profile-display-name').textContent = state.name
  $('profile-level').textContent = 'Lv. ' + level
  $('profile-xp').textContent = state.xp.toLocaleString() + ' XP'
  $('profile-sessions').textContent = state.records.length + ' 次'
  $('profile-streak').textContent = state.streak + ' 天'
  $('profile-goal-label').textContent = pct + '%'
  $('profile-goal-bar').style.width = pct + '%'
  $('profile-goal-caption').textContent = mins + ' / ' + state.goal + ' 分鐘'
  $('profile-level-progress').textContent = levelXP + ' / 600 XP'
  $('profile-level-bar').style.width = levelXP / 6 + '%'
  $('profile-email-display').textContent = currentUser?.email || ''
  $('profile-recent-records').innerHTML =
    state.records
      .slice(0, 5)
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${r.minutes} 分鐘・${esc(r.date)}</span></div>`,
      )
      .join('') ||
    '<div class="empty-state"><img src="/assets/open-book.png" alt=""><b>還沒有學習紀錄</b><span>完成第一段專注後，這裡會留下你的足跡。</span></div>'
  renderGarden()
  renderRooms()
  renderFriends()
  renderChallenges()
  renderAnalytics()
  renderRecords()
}
// profiles 的週目標是分鐘，畫面沿用小時。
function applyProfile(profile) {
  state.name =
    profile.display_name ||
    currentUser.user_metadata?.display_name ||
    defaults.name
  state.bio = profile.bio ?? ''
  state.goal = profile.daily_goal_minutes ?? defaults.goal
  state.weeklyGoal =
    (profile.weekly_goal_minutes ?? defaults.weeklyGoal * 60) / 60
  state.subject = profile.subject || defaults.subject
  const subjects = $('profile-subject')
  subjects.querySelector('[data-custom]')?.remove()
  if (![...subjects.options].some((option) => option.value === state.subject)) {
    const option = new Option(state.subject, state.subject)
    option.dataset.custom = 'true'
    subjects.add(option)
  }
  titles.home[0] = '哈囉，' + state.name + '！'
  if ($('view-home').classList.contains('active'))
    $('page-title').textContent = titles.home[0]
}

const saveButton = document.querySelector('[data-action="saveProfile"]')
async function saveProfile() {
  if (!currentUser || saveButton.disabled) return
  for (const id of ['daily-goal', 'weekly-goal']) {
    if (!$(id).reportValidity()) return
  }
  const user = currentUser
  saveButton.disabled = true
  saveButton.textContent = '儲存中…'
  try {
    const profile = await updateProfile(
      {
        display_name: $('profile-name').value,
        bio: $('profile-bio').value,
        subject: $('profile-subject').value,
        daily_goal_minutes: Number($('daily-goal').value),
        weekly_goal_minutes: Math.round(Number($('weekly-goal').value) * 60),
      },
      user.id,
    )
    if (user !== currentUser) return
    applyProfile(profile)
    renderAll()
    toast('個人資料已儲存')
  } catch (error) {
    if (user === currentUser) toast(error.message)
  } finally {
    saveButton.disabled = false
    saveButton.textContent = '儲存個人資料'
  }
}

// 建立房間與新增好友的對話框
function openModal(type) {
  $('modal').classList.add('show')
  if (type === 'create-room') {
    $('modal-title').textContent = '建立自習室'
    $('modal-body').innerHTML =
      `<input id="new-room" class="field" placeholder="自習室名稱"><select id="new-type" class="field"><option>自由自習</option><option>考試準備</option><option>英文學習</option><option>財務管理</option><option>程式設計</option></select><button class="btn" data-action="createRoom">建立房間</button>`
  } else {
    $('modal-title').textContent = '新增好友'
    $('modal-body').innerHTML =
      `<input id="new-friend" class="field" placeholder="輸入好友名稱"><button class="btn" data-action="addFriend">新增好友</button>`
  }
}
function closeModal() {
  $('modal').classList.remove('show')
}
function createRoom() {
  let n = $('new-room').value.trim()
  if (!n) return toast('請輸入房間名稱')
  state.rooms.unshift({ name: n, type: $('new-type').value, people: 1 })
  closeModal()
  persist()
  toast('自習室已建立')
}
function addFriend() {
  let n = $('new-friend').value.trim()
  if (!n) return toast('請輸入好友名稱')
  if (state.friends.includes(n)) return toast('好友已存在')
  state.friends.push(n)
  closeModal()
  persist()
  toast('好友已新增')
}

// 模擬共讀計時與留言
function liveStart() {
  if (liveTick) return
  liveTick = setInterval(() => {
    liveRemaining = Math.max(0, liveRemaining - 1)
    $('live-clock').textContent = fmt(liveRemaining)
    if (!liveRemaining) {
      livePause()
      toast('共同專注結束！')
    }
  }, 1000)
}
function livePause() {
  clearInterval(liveTick)
  liveTick = null
}
function sendChat() {
  let v = $('chat-input').value.trim()
  if (!v) return
  let d = document.createElement('div')
  d.className = 'bubble me'
  d.textContent = state.name + '：' + v
  $('chat-messages').append(d)
  $('chat-input').value = ''
  $('chat-messages').scrollTop = $('chat-messages').scrollHeight
}
function exportData() {
  let blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    }),
    a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'StudyVerse-learning-data.json'
  a.click()
  URL.revokeObjectURL(a.href)
}
function esc(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
}

// 會員表單與登入狀態管理
let authMode = 'login'
function showAuthNotice(message) {
  const err = $('auth-error')
  err.textContent = message
  err.classList.add('show')
}
function switchAuthMode(mode) {
  authMode = mode
  $('auth-confirm').value = ''
  for (const id of ['auth-name-field', 'auth-confirm-field', 'auth-terms']) {
    $(id).style.display = mode === 'register' ? '' : 'none'
  }
  $('login-tab').classList.toggle('active', mode === 'login')
  $('register-tab').classList.toggle('active', mode === 'register')
  $('auth-name-field').hidden = mode !== 'register'
  $('auth-confirm-field').hidden = mode !== 'register'
  $('auth-terms').hidden = mode !== 'register'
  $('auth-options').style.display = mode === 'login' ? 'flex' : 'none'
  $('auth-title').textContent =
    mode === 'login' ? '歡迎回到 StudyVerse' : '建立你的 StudyVerse 帳號'
  $('auth-subtitle').textContent =
    mode === 'login'
      ? '登入你的帳號，繼續今天的專注計畫與植物養成。'
      : '建立個人學習空間，從今天開始培養專注習慣。'
  $('auth-submit').textContent =
    mode === 'login' ? '登入並進入花園 →' : '建立帳號並開始 →'
  $('auth-password').autocomplete =
    mode === 'login' ? 'current-password' : 'new-password'
  $('auth-password').value = ''
  $('auth-error').classList.remove('show')
}
function setBusy(message = '') {
  for (const id of ['login-tab', 'register-tab', 'auth-submit'])
    $(id).disabled = Boolean(message)
  $('auth-submit').textContent =
    message || (authMode === 'login' ? '登入並進入花園 →' : '建立帳號並開始 →')
}

// 帳號切換時中止計時並清除記憶體及未送出的內容，保留各自的本機進度。
function resetAccount() {
  currentUser = null
  titles.home[0] = '哈囉，' + defaults.name + '！'
  $('page-title').textContent = titles.home[0]
  $('page-sub').textContent = titles.home[1]
  $('profile-subject').querySelector('[data-custom]')?.remove()
  state = structuredClone(defaults)
  $('main-app').classList.remove('authenticated')
  $('auth-screen').style.display = 'grid'
  $('auth-form').reset()
  switchAuthMode('login')
  duration = 25 * 60
  resetTimer()
  livePause()
  liveRemaining = 45 * 60
  $('live-clock').textContent = fmt(liveRemaining)
  $('chat-messages')
    .querySelectorAll('.me')
    .forEach((node) => node.remove())
  $('chat-input').value = ''
  $('room-search').value = ''
  $('room-filter').value = ''
  $('subject').selectedIndex = 0
  $('modal-body').replaceChildren()
  closeModal()
  $('toast').classList.remove('show')
  showChallengeTab('daily')
  renderAll()
}

// 每次以 SDK 當前 Session 為準，避免較慢的舊請求覆蓋新帳號。
let revision = 0
async function restoreAccount() {
  const version = ++revision
  let hasSession = false
  try {
    const session = await getSession()
    if (version !== revision) return
    if (!session) {
      if (currentUser) resetAccount()
      return
    }
    if (currentUser?.id === session.user.id) return
    hasSession = true
    resetAccount()
    setBusy('載入個人資料中…')
    const profile = await getProfile()
    if (version !== revision || profile.id !== session.user.id) return
    currentUser = session.user
    loadProgress()
    applyProfile(profile)
    $('auth-screen').style.display = 'none'
    $('main-app').classList.add('authenticated')
    go('home')
  } catch (error) {
    if (version !== revision) return
    resetAccount()
    showAuthNotice(error.message)
    // Auth 成功但個資載入失敗時，仍可主動結束有效的 Session。
    if (hasSession) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'logout-btn'
      button.dataset.action = 'logout'
      button.textContent = '登出'
      $('auth-error').append(button)
    }
  } finally {
    if (version === revision) setBusy()
  }
}

let submitting = false
async function handleAuth(event) {
  event.preventDefault()
  if (submitting || $('auth-submit').disabled) return
  const email = $('auth-email').value.trim()
  const password = $('auth-password').value
  const name = $('auth-name').value.trim()
  const register = authMode === 'register'
  if (register) {
    if (!name) return showAuthNotice('請輸入你的暱稱。')
    if (password !== $('auth-confirm').value)
      return showAuthNotice('兩次輸入的密碼不一致。')
    if (!$('auth-agree').checked)
      return showAuthNotice('請先勾選同意服務條款。')
  }
  $('auth-error').classList.remove('show')
  submitting = true
  setBusy(register ? '註冊中…' : '登入中…')
  try {
    setRememberMe(register || $('auth-remember').checked)
    const result = register
      ? await signUp(email, password, name)
      : await signIn(email, password)
    if (!result.session) {
      switchAuthMode('login')
      showAuthNotice(
        register
          ? '請至信箱收取驗證信，完成驗證後再登入。若已註冊，請直接登入。'
          : '尚未取得登入狀態，請重新登入。',
      )
      return
    }
    await restoreAccount()
  } catch (error) {
    showAuthNotice(error.message)
  } finally {
    $('auth-password').value = ''
    $('auth-confirm').value = ''
    submitting = false
    setBusy()
  }
}

async function logout() {
  const buttons = document.querySelectorAll('[data-action="logout"]')
  buttons.forEach((button) => (button.disabled = true))
  try {
    await signOut()
    revision++
    resetAccount()
  } catch (error) {
    toast(error.message)
  } finally {
    buttons.forEach((button) => (button.disabled = false))
  }
}

// 統一處理按鈕，讓重新產生的房間、好友和獎勵也能接收點擊。
const actions = {
  switchAuthMode,
  showAuthNotice,
  logout,
  go,
  joinRoom,
  startTimer,
  pauseTimer,
  resetTimer,
  waterPlants,
  openModal,
  showChallengeTab,
  saveProfile,
  exportData,
  liveStart,
  livePause,
  leaveRoom,
  sendChat,
  closeModal,
  createRoom,
  addFriend,
  inviteFriend,
  setTimer: (value) => setTimer(Number(value)),
  claimReward: (_, data) => claimReward(Number(data.index), Number(data.cost)),
  viewBadges: () => {
    go('challenges')
    showChallengeTab('badges')
  },
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]')
  if (button)
    actions[button.dataset.action](button.dataset.value, button.dataset)
})

// 表單、篩選和鍵盤事件分別綁定在原本的欄位。
$('auth-form').addEventListener('submit', handleAuth)
$('room-search').addEventListener('input', renderRooms)
$('room-filter').addEventListener('change', renderRooms)
$('chat-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendChat()
})
document
  .querySelectorAll('[data-action="toggleFurniture"]')
  .forEach((input) => {
    input.addEventListener('change', () =>
      toggleFurniture(input.dataset.value, input.checked),
    )
  })

// 移除舊版明文帳號與登入標記，永不匯入舊版共用學習資料。
for (const key of [
  'studyverse-accounts',
  'studyverse-session',
  'studyverse-user-email',
]) {
  localStorage.removeItem(key)
  sessionStorage.removeItem(key)
}
switchAuthMode('login')
setBusy('確認登入狀態中…')
restoreAccount()

// 等 Auth 回呼結束再查詢，避免 SDK 鎖定。表單送出時由 handleAuth 接手。
const unsubscribe = onAuthStateChange((event) => {
  if (event === 'INITIAL_SESSION' || submitting) return
  if (
    event === 'SIGNED_OUT' ||
    event === 'SIGNED_IN' ||
    event === 'USER_UPDATED'
  ) {
    setTimeout(restoreAccount, 0)
  }
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)
