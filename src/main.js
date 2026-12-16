import * as study from './studyTimer.js'
import { getStudyStatistics, getStudyRecords } from './services/studyService.js'
import { openChat, closeChat, updateChatMembers, sendChat } from './chat.js'
import * as roomApi from './services/roomService.js'
import {
  signIn,
  signUp,
  signOut,
  getSession,
  onAuthStateChange,
} from './services/authService.js'
import { getProfile, updateProfile } from './services/profileService.js'
import { setRememberMe } from './lib/supabase.js'
import {
  getGardenState,
  waterPlant,
  setFurniture,
  claimReward as apiClaimReward,
  syncDailyQuests,
} from './services/gardenService.js'
import {
  sendFriendRequest,
  respondFriendRequest,
  getFriends,
  getFriendRequests,
  getRoomInvites,
  inviteToRoom as apiInviteToRoom,
  acceptRoomInvite,
  declineRoomInvite,
} from './services/friendService.js'

// 本機展示資料與共用工具
function assetPath(name) {
  return `${import.meta.env.BASE_URL}assets/${name}.png`
}

function sticker(name, alt = '', cls = '') {
  return `<img class="sv-sticker ${cls}" src="${assetPath(name)}" alt="${alt}" loading="lazy">`
}
const defaults = {
  name: '學習者',
  goal: 240,
  xp: 0,
  streak: 0,
  furniture: { shelf: true, desk: true, lamp: true },
  records: [],
  friends: [],
  challenges: [false, false, false, false, false],
  bio: '',
  subject: '財務管理',
  weeklyGoal: 15,
  challengeXP: 0,
  claimedRewards: [],
  joinedRoomToday: false,
  wateredToday: false,
  invitedToday: false,
}
let currentUser = null
let state = structuredClone(defaults)
let friendRequests = []
let roomInvites = []

// 花園、每日挑戰、好友都改由資料庫保存，登入後向伺服器讀取一次。
// 用 allSettled 容錯：對應的 SQL migration 尚未執行時仍可正常登入，只是那幾個區塊維持預設值。
async function loadServerState(user) {
  const results = await Promise.allSettled([
    getGardenState(),
    syncDailyQuests(),
    getFriends(),
    getFriendRequests(),
    getRoomInvites(),
  ])
  if (user !== currentUser) return
  const [gardenRow, questsRow, friendList, reqs, invites] = results.map((r) =>
    r.status === 'fulfilled' ? r.value : null,
  )
  if (gardenRow) applyGarden(gardenRow)
  if (questsRow) applyQuests(questsRow)
  state.friends = friendList || []
  friendRequests = reqs || []
  roomInvites = invites || []
  if (results.some((r) => r.status === 'rejected')) {
    toast('部分功能尚未啟用（花園／挑戰／好友），請確認資料庫 migration 是否已執行。')
  }
}
function applyGarden(row) {
  state.furniture = { ...defaults.furniture, ...row.furniture }
  state.waterCount = row.water_count
  state.claimedRewards = row.claimed_rewards || []
}
function applyQuests(row) {
  state.challenges = row.completed
  state.challengeXP = row.xp_from_quests
  state.joinedRoomToday = row.joined_room
  state.wateredToday = row.watered_plant
  state.invitedToday = row.invited_friend
}
async function refreshXp() {
  const user = currentUser
  try {
    const profile = await getProfile()
    if (user !== currentUser || profile.id !== user.id) return
    state.xp = profile.xp || 0
    renderAll()
  } catch {
    // 僅影響顯示用的 XP 數字，失敗時維持目前畫面即可，不打擾使用者。
  }
}
async function syncQuests(flags) {
  const user = currentUser
  try {
    const row = await syncDailyQuests(flags)
    if (user !== currentUser) return
    applyQuests(row)
    renderAll()
  } catch {
    // 背景同步，失敗不中斷操作，下次觸發時會重試。
  }
}
const $ = (id) => document.getElementById(id)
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
  live: ['自習室', '與夥伴一起安靜專注。'],
}
function go(v) {
  if (activeRoom && v !== 'live') return exitRoom(v)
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
  if (['home', 'analytics', 'timer', 'profile'].includes(v)) refreshStudy()
  if (v === 'rooms' || v === 'home') refreshRooms()
  renderAll()
  window.scrollTo(0, 0)
}
document.querySelectorAll('.nav').forEach((a) =>
  a.addEventListener('click', (e) => {
    e.preventDefault()
    go(a.dataset.view)
  }),
)

// 學習資料只取自雲端。跨日依結束時間歸入臺北日期。
const zone = 'Asia/Taipei'
const taipeiDay = (date) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(date)
function formatTime(seconds) {
  const value = Math.round(seconds)
  const rest = value % 60
  return (
    (value >= 60 || !rest ? Math.floor(value / 60) + ' 分鐘' : '') +
    (rest ? ' ' + rest + ' 秒' : '')
  )
}
let stats = null
let studyVersion = 0
function asRecord(row) {
  return {
    subject: row.subject,
    seconds: row.duration_seconds,
    minutes: row.duration_seconds / 60,
    day: taipeiDay(new Date(row.ended_at)),
    date: new Date(row.ended_at).toLocaleString('zh-TW', { timeZone: zone }),
  }
}
async function refreshStudy() {
  const user = currentUser
  if (!user) return
  const version = ++studyVersion
  try {
    const [summary, records] = await Promise.all([
      getStudyStatistics(),
      getStudyRecords(),
    ])
    if (user !== currentUser || version !== studyVersion) return
    stats = summary
    state.records = records.map(asRecord)
    renderAll(true)
    syncQuests({})
  } catch (error) {
    if (user === currentUser && version === studyVersion) {
      $('analytics-records').textContent = error.message
      toast(error.message)
    }
  }
}
function studySaved(row) {
  if (row.status === 'completed') {
    toast(row.room_id ? '共同專注已儲存！' : '專注完成！獲得 15 XP')
    if (!row.room_id) refreshXp()
  } else toast('已取消本次專注。')
  refreshStudy()
  syncQuests({})
}

// 花園成長與家具顯示
async function waterPlants() {
  const user = currentUser
  try {
    const row = await waterPlant()
    if (user !== currentUser) return
    applyGarden(row)
    toast('植物喝飽水了！+15 XP')
    renderAll()
    await refreshXp()
    syncQuests({ wateredPlant: true })
  } catch (error) {
    if (user === currentUser) toast(error.message)
  }
}
async function toggleFurniture(k, val) {
  try {
    const row = await setFurniture(k, val)
    applyGarden(row)
    toast(val ? '家具已擺放' : '家具已收起')
    renderAll()
  } catch (error) {
    toast(error.message)
    renderGarden()
  }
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
    l.innerHTML = `<img class="sv-sticker sm" src="${assetPath('lamp')}" alt=""> 暖光桌燈`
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

// 雲端房間與成員只保留在記憶體，不寫入本機學習紀錄。
let rooms = []
let roomNotice = ''
let activeRoom = null
let stopWatching = null
let listVersion = 0
let roomTask = null

function roomCard(room, quick = false) {
  const label = room.myRole ? '進入自習室' : '加入自習室'
  const detail = [
    room.subject,
    room.is_private ? '私人' : '公開',
    room.myRole === 'owner' ? '我是房主' : room.myRole ? '已加入' : '',
    room.max_members ? '上限 ' + room.max_members + ' 人' : '',
  ]
    .filter(Boolean)
    .join('・')
  return `<div class="room ${quick ? '' : 'between mobile-stack'}"><div><b>${sticker('open-book')} ${esc(room.name)}</b><p class="muted">${esc(detail)}</p></div><button class="btn secondary" data-action="joinRoom" data-value="${esc(room.id)}">${label}</button></div>`
}

function renderRooms() {
  const query = $('room-search').value.trim().toLowerCase()
  const subject = $('room-filter').value
  const matches = rooms.filter(
    (r) =>
      r.name.toLowerCase().includes(query) &&
      (!subject || subject === r.subject),
  )
  const quick = rooms.find((r) => r.myRole) || rooms[0]
  $('quick-room').innerHTML = quick
    ? roomCard(quick, true)
    : '<button class="btn secondary" data-action="go" data-value="rooms">探索自習室</button>'
  $('rooms-list').innerHTML =
    matches.map((r) => roomCard(r)).join('') ||
    `<div class="empty-state"><img src="${assetPath('night-room')}" alt=""><b>${esc(roomNotice || '找不到符合的自習室')}</b></div>`
}

async function refreshRooms() {
  const version = ++listVersion
  if (!currentUser) return
  roomNotice = '正在讀取自習室…'
  renderRooms()
  try {
    const list = await roomApi.getRooms()
    if (version !== listVersion) return
    rooms = list
    roomNotice = ''
  } catch (error) {
    if (version !== listVersion) return
    rooms = []
    roomNotice = error.message
  }
  renderRooms()
}

// 同一次只處理一個房間操作，切換帳號後忽略原帳號的結果。
async function runRoomTask(operation) {
  if (!currentUser || roomTask) return
  const user = currentUser
  roomTask = user
  const buttons = document.querySelectorAll(
    '#view-live button[data-action^="live"],[data-action="leaveRoom"],[data-action="createRoom"],[data-action="joinRoom"],[data-action="joinByCode"]',
  )
  buttons.forEach((b) => (b.disabled = true))
  try {
    await operation(user)
  } catch (error) {
    if (user === currentUser) toast(error.message)
  } finally {
    if (roomTask === user) roomTask = null
    buttons.forEach((b) => (b.disabled = false))
  }
}

function createRoom() {
  return runRoomTask(async (user) => {
    const room = await roomApi.createRoom({
      name: $('new-room').value,
      subject: $('new-type').value,
      is_private: $('new-private').checked,
    })
    if (user !== currentUser) return
    closeModal()
    await enterRoom(room, user)
  })
}

function joinRoom(id) {
  return runRoomTask(async (user) => {
    const input = $('room-code').value.trim()
    let room = rooms.find((r) => (id ? r.id === id : r.room_code === input))
    if (id && !room) throw new Error('房間清單已變更，請重新選擇。')
    const code = room?.room_code || input
    if (!room?.myRole) {
      await roomApi.joinRoom(code)
      if (user !== currentUser) return
      // 私人房間可能在加入後才看得見，不依賴 RPC 回傳格式。
      if (!room) {
        const list = await roomApi.getRooms()
        room =
          list.find((r) => r.room_code === code) ||
          list.find((r) => r.room_code?.toUpperCase() === code.toUpperCase())
      }
    }
    if (!room) throw new Error('找不到房間，請重新整理自習室清單。')
    await enterRoom(room, user)
  })
}

const statusLabels = { idle: '待機', focus: '專注中', break: '休息中' }
function displayMembers(room, members) {
  const mine = members.find((m) => m.user_id === currentUser.id)
  if (!mine) throw new Error('尚未取得房間成員資格，請重新整理清單。')
  room.myRole = mine.role
  room.status = mine.focus_status
  $('leave-room').textContent = mine.role === 'owner' ? '返回清單' : '離開房間'
  $('live-info').textContent = [
    room.subject,
    room.is_private ? '私人' : '公開',
    members.length +
      (room.max_members ? ' / ' + room.max_members : '') +
      ' 位成員',
  ].join('・')
  $('live-members').replaceChildren(
    ...members.map((member) => {
      const tag = document.createElement('span')
      tag.className = 'tag'
      const name =
        member === mine
          ? '我'
          : room.people?.get(member.user_id)?.display_name ||
            member.user_id.slice(0, 6)
      tag.textContent =
        (member.role === 'owner' ? '房主 ' : '成員 ') +
        name +
        '・' +
        statusLabels[member.focus_status]
      return tag
    }),
  )
}

async function enterRoom(room, user) {
  if (user !== currentUser) return
  const members = await roomApi.getRoomMembers(room.id)
  if (user !== currentUser) return
  const current = { ...room }
  displayMembers(current, members)
  activeRoom = current
  $('live-name').textContent = room.name
  $('live-code').textContent = '房間代碼 ' + room.room_code
  $('room-code').value = ''
  titles.live[0] = room.name
  syncQuests({ joinedRoom: true })
  go('live')
  current.members = members
  openChat(current, user.id, members, (people) => {
    if (activeRoom !== current) return
    current.people = people
    displayMembers(current, current.members)
  })
  stopWatching = roomApi.watchMembers(room.id, refreshMembers)
}

let memberVersion = 0
async function refreshMembers() {
  const room = activeRoom
  const version = ++memberVersion
  if (!room) return
  try {
    const members = await roomApi.getRoomMembers(room.id)
    if (room !== activeRoom || version !== memberVersion) return
    if (!members.some((m) => m.user_id === currentUser.id)) {
      clearRoom()
      go('rooms')
      toast('已不在此房間。')
      return
    }
    room.members = members
    displayMembers(room, members)
    updateChatMembers(room, members)
    if (room.status !== 'focus' && study.studyingIn(room.id)) study.pause()
  } catch (error) {
    if (room === activeRoom) $('live-info').textContent = error.message
  }
}

function clearRoom() {
  stopWatching?.()
  stopWatching = null
  if (activeRoom && study.studyingIn(activeRoom.id)) study.pause()
  activeRoom = null
  $('live-members').replaceChildren()
  $('live-code').textContent =
    $('live-name').textContent =
    $('live-info').textContent =
      ''
  closeChat()
}

async function syncRoomFocus(id, status) {
  const room = activeRoom
  if (room?.id !== id) return
  await roomApi.updateFocusStatus(id, status)
  if (room !== activeRoom) return
  room.status = status
  await refreshMembers()
}
function setFocus(status) {
  return runRoomTask(async () => {
    const room = activeRoom
    if (!room) return
    if (status === 'focus') await study.start(room)
    else {
      if (study.studyingIn(room.id)) study.pause()
      await syncRoomFocus(room.id, 'break')
    }
  })
}

// 切換分頁只結束專注。只有一般成員明確按下離開才刪除自己的成員紀錄。
function exitRoom(view, remove = false) {
  return runRoomTask(async () => {
    const room = activeRoom
    if (!room) return
    if (study.studyingIn(room.id)) {
      if (remove && room.myRole === 'member') {
        if (!(await study.finish('cancelled'))) return
      } else study.pause()
    }
    if (room !== activeRoom) return
    if (remove && room.myRole === 'member') await roomApi.leaveRoom(room.id)
    else if (room.status !== 'idle')
      await roomApi.updateFocusStatus(room.id, 'idle')
    if (room !== activeRoom) return
    clearRoom()
    go(view)
  })
}

function renderFriends() {
  $('friends-list').innerHTML =
    state.friends
      .map(
        (f) =>
          `<div class="friend between"><div><b>${sticker('avatar', '學習夥伴')} ${esc(f.display_name || '學習夥伴')}</b><div class="muted">${statusLabels[f.focus_status] || '目前離線'}</div></div><button class="btn secondary" data-action="inviteFriend" data-value="${esc(f.user_id)}">邀請專注</button></div>`,
      )
      .join('') ||
    `<div class="empty-state"><img src="${assetPath('study-friends')}" alt=""><b>還沒有好友</b><span>新增好友，一起累積學習時光。</span></div>`
  $('friend-count').textContent = state.friends.length + ' 人'
  renderFriendRequests()
  renderRoomInvites()
}
function renderFriendRequests() {
  const box = $('friend-requests-list')
  if (!box) return
  const incoming = friendRequests.filter((r) => r.direction === 'incoming')
  const outgoing = friendRequests.filter((r) => r.direction === 'outgoing')
  box.innerHTML =
    incoming
      .map(
        (r) =>
          `<div class="friend between"><b>${esc(r.display_name || '學習夥伴')}</b><div class="row"><button class="btn secondary" data-action="respondFriend" data-value="${esc(r.id)}" data-accept="1">接受</button><button class="btn ghost" data-action="respondFriend" data-value="${esc(r.id)}" data-accept="0">拒絕</button></div></div>`,
      )
      .join('') +
      outgoing
        .map(
          (r) =>
            `<div class="friend between"><b>${esc(r.display_name || '學習夥伴')}</b><span class="muted">已送出邀請，等待對方確認</span></div>`,
        )
        .join('') || '<p class="muted">目前沒有待處理的好友邀請。</p>'
}
function renderRoomInvites() {
  const box = $('room-invites-list')
  if (!box) return
  box.innerHTML =
    roomInvites
      .map(
        (i) =>
          `<div class="room between"><div><b>${esc(i.room_name)}</b><p class="muted">${esc(i.inviter_name || '朋友')} 邀請你加入</p></div><div class="row"><button class="btn secondary" data-action="acceptInvite" data-value="${esc(i.id)}">加入</button><button class="btn ghost" data-action="declineInvite" data-value="${esc(i.id)}">拒絕</button></div></div>`,
      )
      .join('') || '<p class="muted">目前沒有自習室邀請。</p>'
}
async function refreshFriends() {
  const user = currentUser
  try {
    const [list, reqs] = await Promise.all([getFriends(), getFriendRequests()])
    if (user !== currentUser) return
    state.friends = list
    friendRequests = reqs
    renderFriends()
  } catch (error) {
    if (user === currentUser) toast(error.message)
  }
}
async function addFriend() {
  const email = $('new-friend').value.trim()
  if (!email) return toast('請輸入好友的電子郵件')
  try {
    const req = await sendFriendRequest(email)
    closeModal()
    toast(req.status === 'accepted' ? '已成為好友！' : '已送出好友邀請')
    await refreshFriends()
  } catch (error) {
    toast(error.message)
  }
}
async function respondFriend(id, accept) {
  try {
    await respondFriendRequest(id, accept)
    toast(accept ? '已成為好友！' : '已拒絕邀請')
    await refreshFriends()
  } catch (error) {
    toast(error.message)
  }
}
function inviteFriend(id) {
  const friend = state.friends.find((f) => f.user_id === id)
  syncQuests({ invitedFriend: true })
  toast('已送出專注邀請給 ' + (friend?.display_name || '好友') + '（示範通知）')
}
async function inviteFriendToRoom(friendId) {
  if (!activeRoom) return
  try {
    await apiInviteToRoom(activeRoom.id, friendId)
    closeModal()
    toast('已送出自習室邀請')
  } catch (error) {
    toast(error.message)
  }
}
async function acceptInvite(id) {
  try {
    await acceptRoomInvite(id)
    toast('已加入自習室')
    roomInvites = roomInvites.filter((i) => i.id !== id)
    renderRoomInvites()
    refreshRooms()
  } catch (error) {
    toast(error.message)
  }
}
async function declineInvite(id) {
  try {
    await declineRoomInvite(id)
    roomInvites = roomInvites.filter((i) => i.id !== id)
    renderRoomInvites()
  } catch (error) {
    toast(error.message)
  }
}

// 每日挑戰、徽章與獎勵
// 任務內容與獎勵需對應 supabase/migrations/005_gamification.sql 的 sync_daily_quests，
// 完成判定與加 XP 都在伺服器端執行，這裡只負責顯示。
const questDefs = [
  {
    title: '完成一段 25 分鐘專注',
    desc: '完成一段完整的專注時段，替今天揭開序幕。',
    reward: 20,
    icon: 'pomodoro',
  },
  {
    title: '今日累積學習 2 小時',
    desc: '累積 120 分鐘專注時間，穩定前進。',
    reward: 40,
    icon: 'calendar',
  },
  {
    title: '加入一次線上自習室',
    desc: '走進共學空間，和其他學習者一起努力。',
    reward: 20,
    icon: 'open-book',
  },
  {
    title: '為花園植物澆水',
    desc: '照顧你的植物，讓花園繼續成長。',
    reward: 15,
    icon: 'watering-can',
  },
  {
    title: '邀請好友一起專注',
    desc: '送出一則共學邀請，分享你的專注時光。',
    reward: 25,
    icon: 'study-friends',
  },
]
function todayMinutes() {
  return (stats?.todaySeconds ?? 0) / 60
}
function renderChallenges() {
  const done = state.challenges.filter(Boolean).length,
    pct = Math.round((done / questDefs.length) * 100)
  $('challenge-list').innerHTML = questDefs
    .map(
      (q, i) =>
        `<div class="quest-card ${state.challenges[i] ? 'done' : ''}"><div class="quest-icon"><img src="${assetPath(q.icon)}" alt=""></div><div class="quest-copy"><b>${q.title}</b><small>${q.desc}</small></div><span class="quest-reward">${state.challenges[i] ? '已完成' : '+' + q.reward + ' XP'}</span></div>`,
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
    ['初學者', '完成第一次專注', (stats?.completedCount ?? 0) >= 1, 'pomodoro'],
    [
      '持之以恆',
      '累積 5 次專注',
      (stats?.completedCount ?? 0) >= 5,
      'calendar',
    ],
    [
      '專注達人',
      '累積 10 小時專注',
      (stats?.totalSeconds ?? 0) / 60 >= 600,
      'xp-star',
    ],
    ['社交學習家', '新增 3 位好友', state.friends.length >= 3, 'study-friends'],
    ['花園園丁', '為植物澆水 5 次', (state.waterCount || 0) >= 5, 'leaf-plant'],
    [
      '深夜學者',
      '完成 20 次專注',
      (stats?.completedCount ?? 0) >= 20,
      'night-room',
    ],
  ]
  $('badge-grid').innerHTML = items
    .map(
      ([n, d, ok, ic]) =>
        `<div class="badge-item ${ok ? '' : 'locked'}"><img src="${assetPath(ic)}" alt=""><b>${n}</b><small>${ok ? '已解鎖' : d}</small></div>`,
    )
    .join('')
  $('profile-badges').innerHTML = items
    .slice(0, 3)
    .map(
      ([n, d, ok, ic]) =>
        `<div class="badge-mini"><img src="${assetPath(ic)}" alt="">${n}<br><span class="muted">${ok ? '已解鎖' : '尚未解鎖'}</span></div>`,
    )
    .join('')
}
function renderLeaderboard() {
  const rows = [
    {
      name: state.name,
      minutes: (stats?.totalSeconds ?? 0) / 60,
      you: true,
    },
    { name: 'Amy', minutes: 320 },
    { name: 'Kevin', minutes: 275 },
    { name: 'Yuki', minutes: 210 },
  ].sort((a, b) => b.minutes - a.minutes)
  $('leaderboard').innerHTML = rows
    .map(
      (r, i) =>
        `<div class="leader-row"><div class="leader-rank">${i + 1}</div><div><b>${esc(r.name)} ${r.you ? '<span class="tag">你</span>' : ''}</b><div class="muted">本週專注累積</div></div><strong>${formatTime(r.seconds)}</strong></div>`,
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
        `<div class="reward-item"><img src="${assetPath(ic)}" alt=""><b>${n}</b><small>${d}</small><button class="btn ${state.claimedRewards.includes(i) ? 'secondary' : ''}" ${state.claimedRewards.includes(i) || state.xp < c ? 'disabled' : ''} data-action="claimReward" data-index="${i}" data-cost="${c}">${state.claimedRewards.includes(i) ? '已兌換' : c + ' XP 兌換'}</button></div>`,
    )
    .join('')
}
async function claimReward(i, c) {
  if (state.claimedRewards.includes(i) || state.xp < c) return
  try {
    const row = await apiClaimReward(i, c)
    applyGarden(row)
    toast('獎勵兌換成功！')
    renderAll()
    await refreshXp()
  } catch (error) {
    toast(error.message)
  }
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
  $('total-hours').textContent = stats ? formatTime(stats.totalSeconds) : '—'
  $('session-count').textContent = stats ? stats.completedCount + ' 次' : '—'
  $('avg-session').textContent = stats ? formatTime(stats.averageSeconds) : '—'
  $('weekly-time').textContent = stats ? formatTime(stats.weeklySeconds) : '—'
  $('analytics-xp').textContent = state.xp.toLocaleString() + ' XP'
  $('analytics-records').innerHTML =
    state.records
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${formatTime(r.seconds)}・${esc(r.date)}</span></div>`,
      )
      .join('') ||
    `<div class="empty-state"><img src="${assetPath('open-book')}" alt=""><b>等待你的第一筆紀錄</b><span>完成專注後，學習統計會自動更新。</span></div>`
  const days = stats?.lastSevenDays || []
  const vals = days.map((day) => Number((day.seconds / 60).toFixed(2)))
  $('analytics-chart').innerHTML = vals
    .map(
      (v, i) =>
        `<div class="barwrap"><div class="bar" style="height:${Math.max(5, (v / Math.max(1, ...vals)) * 125)}px"></div>${['日', '一', '二', '三', '四', '五', '六'][new Date(days[i].date).getUTCDay()]}<br>${v}</div>`,
    )
    .join('')
}
function renderRecords() {
  $('timer-records').innerHTML =
    state.records
      .filter((row) => row.day === stats?.today)
      .slice(0, 6)
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${formatTime(r.seconds)}</span></div>`,
      )
      .join('') ||
    `<div class="empty-state"><img src="${assetPath('pomodoro')}" alt=""><b>還沒有專注紀錄</b><span>開始第一段專注，讓努力留下足跡。</span></div>`
}

function renderAll(keepProfileDraft = false) {
  let mins = todayMinutes(),
    level = Math.floor(state.xp / 600) + 1,
    levelXP = state.xp % 600,
    pct = Math.min(100, Math.round((mins / state.goal) * 100))
  $('user-name').textContent = state.name
  $('level').textContent = level
  $('xp-home').textContent = state.xp.toLocaleString() + ' XP'
  $('today-hours').textContent = stats ? formatTime(stats.todaySeconds) : '—'
  $('goal-percent').textContent = pct + '%'
  $('goal-bar').style.width = pct + '%'
  $('streak').textContent = state.streak + ' 天'
  $('plant-progress').style.width = levelXP / 6 + '%'
  $('plant-xp').textContent = levelXP + ' / 600 XP'
  if (!keepProfileDraft) {
    $('profile-name').value = state.name
    $('profile-bio').value = state.bio || ''
    $('daily-goal').value = state.goal
    $('weekly-goal').value = state.weeklyGoal || 15
    $('profile-subject').value = state.subject || '財務管理'
  }
  $('profile-display-name').textContent = state.name
  $('profile-level').textContent = 'Lv. ' + level
  $('profile-xp').textContent = state.xp.toLocaleString() + ' XP'
  $('profile-sessions').textContent = (stats?.completedCount ?? 0) + ' 次'
  $('profile-streak').textContent = state.streak + ' 天'
  $('profile-goal-label').textContent = pct + '%'
  $('profile-goal-bar').style.width = pct + '%'
  $('profile-goal-caption').textContent =
    Number(mins.toFixed(2)) + ' / ' + state.goal + ' 分鐘'
  $('profile-level-progress').textContent = levelXP + ' / 600 XP'
  $('profile-level-bar').style.width = levelXP / 6 + '%'
  $('profile-email-display').textContent = currentUser?.email || ''
  $('profile-recent-records').innerHTML =
    state.records
      .slice(0, 5)
      .map(
        (r) =>
          `<div class="record between"><b>${esc(r.subject)}</b><span>${formatTime(r.seconds)}・${esc(r.date)}</span></div>`,
      )
      .join('') ||
    `<div class="empty-state"><img src="${assetPath('open-book')}" alt=""><b>還沒有學習紀錄</b><span>完成第一段專注後，這裡會留下你的足跡。</span></div>`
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
  state.xp = profile.xp || 0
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

// 建立房間、新增好友與邀請好友加入自習室的對話框
function openModal(type) {
  $('modal').classList.add('show')
  if (type === 'create-room') {
    $('modal-title').textContent = '建立自習室'
    $('modal-body').innerHTML =
      `<input id="new-room" maxlength="60" class="field" placeholder="自習室名稱"><select id="new-type" class="field"><option>自由自習</option><option>考試準備</option><option>英文學習</option><option>財務管理</option><option>程式設計</option></select><label class="toggle"><input type="checkbox" id="new-private">私人房間（使用代碼加入）</label><button class="btn" data-action="createRoom">建立房間</button>`
  } else if (type === 'invite-room') {
    $('modal-title').textContent = '邀請好友加入自習室'
    $('modal-body').innerHTML = state.friends.length
      ? state.friends
          .map(
            (f) =>
              `<div class="friend between"><b>${esc(f.display_name || '學習夥伴')}</b><button class="btn secondary" data-action="inviteToRoom" data-value="${esc(f.user_id)}">邀請加入</button></div>`,
          )
          .join('')
      : '<p class="muted">還沒有好友，先到好友社群加一位吧。</p>'
  } else {
    $('modal-title').textContent = '新增好友'
    $('modal-body').innerHTML =
      `<input id="new-friend" type="email" class="field" placeholder="輸入好友的電子郵件"><button class="btn" data-action="addFriend">送出邀請</button>`
  }
}
function closeModal() {
  $('modal').classList.remove('show')
}

async function exportData() {
  // 匯出時分頁讀完整紀錄，與畫面近期 50 筆的限制分開。
  const user = currentUser
  const records = []
  try {
    let page
    do {
      page = await getStudyRecords({ offset: records.length, limit: 500 })
      if (user !== currentUser) return
      records.push(...page.map(asRecord))
    } while (page.length === 500)
  } catch (error) {
    if (user === currentUser) toast(error.message)
    return
  }
  let blob = new Blob([JSON.stringify({ ...state, records }, null, 2)], {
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
  friendRequests = []
  roomInvites = []
  $('main-app').classList.remove('authenticated')
  $('auth-screen').style.display = 'grid'
  $('auth-form').reset()
  switchAuthMode('login')
  study.detach()
  stats = null
  studyVersion++
  clearRoom()
  rooms = []
  listVersion++
  roomTask = null
  roomNotice = ''
  $('room-code').value = ''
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
    applyProfile(profile)
    await loadServerState(currentUser)
    if (version !== revision) return
    study.attach({
      id: currentUser.id,
      notify: toast,
      focus: syncRoomFocus,
      saved: studySaved,
      refresh: refreshStudy,
    })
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
  study.pause()
  const buttons = document.querySelectorAll('[data-action="logout"]')
  buttons.forEach((button) => (button.disabled = true))
  try {
    if (activeRoom && activeRoom.status !== 'idle') {
      try {
        await roomApi.updateFocusStatus(activeRoom.id, 'idle')
      } catch {
        // 狀態同步失敗仍需允許登出。
      }
    }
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
  startTimer: () => study.start(),
  pauseTimer: () => study.pause(),
  resetTimer: () => study.reset(),
  finishStudy: () => study.finish(),
  waterPlants,
  openModal,
  showChallengeTab,
  saveProfile,
  exportData,
  liveStart: () => setFocus('focus'),
  livePause: () => setFocus('break'),
  leaveRoom: () => exitRoom('rooms', true),
  joinByCode: () => joinRoom(),
  refreshRooms,
  sendChat,
  closeModal,
  createRoom,
  addFriend,
  inviteFriend,
  respondFriend: (id, data) => respondFriend(id, data.accept === '1'),
  acceptInvite,
  declineInvite,
  inviteToRoom: (id) => inviteFriendToRoom(id),
  setTimer: (value) => study.reset(Number(value)),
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
$('room-code').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') joinRoom()
})
$('room-search').addEventListener('input', renderRooms)
$('room-filter').addEventListener('change', renderRooms)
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
