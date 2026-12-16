import { supabase } from '../lib/supabase.js'
import { request } from './authService.js'

// 需先執行 005_gamification.sql，否則下列 RPC 都不存在。
export function getGardenState() {
  return request(() => supabase.rpc('get_garden_state').single(), '無法讀取花園狀態。')
}

export function waterPlant() {
  return request(() => supabase.rpc('water_plant').single(), '澆水失敗，請稍後再試。')
}

export function setFurniture(key, value) {
  return request(
    () => supabase.rpc('set_furniture', { p_key: key, p_value: value }).single(),
    '家具更新失敗。',
  )
}

export function claimReward(index, cost) {
  return request(
    () => supabase.rpc('claim_reward', { p_index: index, p_cost: cost }).single(),
    '兌換失敗，請確認 XP 是否足夠。',
  )
}

// 不傳入任何旗標時單純重新核對當日統計（例如專注完成後呼叫）。
export function syncDailyQuests({
  joinedRoom = false,
  wateredPlant = false,
  invitedFriend = false,
} = {}) {
  return request(
    () =>
      supabase
        .rpc('sync_daily_quests', {
          p_joined_room: joinedRoom,
          p_watered_plant: wateredPlant,
          p_invited_friend: invitedFriend,
        })
        .single(),
    '無法同步每日挑戰進度。',
  )
}
