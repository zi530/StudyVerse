-- 前置：001~004 已建立 profiles、study_sessions、finish_study_session、get_study_statistics。
-- 新增：XP 持久化、花園狀態、每日挑戰紀錄，取代原本只存在瀏覽器 localStorage 的展示資料。
-- 本檔案由前端（main.js 的 questDefs / waterPlants / claimReward）反推設計，
-- 尚未對照 Supabase 實際權限與既有 constraint 命名，請 B 檢查後再執行。
begin;

-- XP 跟 profiles 綁在一起，首頁／花園／挑戰／統計本來就共用同一個數字。
alter table public.profiles
  add column if not exists xp integer not null default 0 check (xp >= 0);

-- 原子加值，避免多分頁或多裝置同時完成任務時互相覆蓋。
create or replace function public.award_xp(p_amount integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare new_xp integer;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  if p_amount is null or p_amount <= 0 then raise exception '無效的經驗值'; end if;
  update public.profiles set xp = xp + p_amount where id = auth.uid()
    returning xp into new_xp;
  if not found then raise exception '找不到個人資料'; end if;
  return new_xp;
end;
$$;
revoke all on function public.award_xp(integer) from public, anon;
grant execute on function public.award_xp(integer) to authenticated;

-- 個人完成專注（非房間）沿用展示版 +15 XP，改在同一筆交易內寫入，不再由前端自行加總。
-- 簽章與 004 相同，CREATE OR REPLACE 會沿用既有的 REVOKE/GRANT，不需重複設定。
create or replace function public.finish_study_session(
  p_id uuid, p_seconds integer, p_status text
) returns public.study_sessions
language plpgsql security invoker set search_path = ''
as $$
declare
  s public.study_sessions;
  finished timestamptz;
begin
  if auth.uid() is null or p_status is null or p_status not in ('completed','cancelled')
    or p_seconds is null or p_seconds < 0 or (p_status = 'completed' and p_seconds = 0)
  then raise exception '無效的專注請求'; end if;

  select * into s from public.study_sessions
    where id = p_id and user_id = auth.uid() and status = 'active' for update;
  if not found then
    -- 首次請求已寫入但回應遺失時，只讀回相同結果，不再重複加 XP。
    select * into s from public.study_sessions
      where id = p_id and user_id = auth.uid() and status = p_status;
    if not found then raise exception '紀錄不存在或已變更'; end if;
    return s;
  end if;

  finished := clock_timestamp();
  if p_status = 'completed' and p_seconds > extract(epoch from finished - s.started_at)
  then raise exception '專注秒數超過實際經過時間'; end if;
  update public.study_sessions set ended_at = finished,
    duration_seconds = case when p_status = 'completed' then p_seconds else 0 end,
    status = p_status
    where id = p_id and user_id = auth.uid() and status = 'active'
    returning * into strict s;

  if p_status = 'completed' and s.room_id is null then
    update public.profiles set xp = xp + 15 where id = auth.uid();
  end if;
  return s;
end;
$$;

-- 花園家具／裝飾與已兌換的 XP 商店獎勵，一人一列。
create table if not exists public.garden_states (
  user_id uuid primary key references auth.users(id) on delete cascade,
  furniture jsonb not null default '{"shelf":true,"desk":true,"lamp":true}'::jsonb,
  water_count integer not null default 0 check (water_count >= 0),
  claimed_rewards integer[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.garden_states enable row level security;
create policy "garden_states_select_own" on public.garden_states
  for select using (auth.uid() = user_id);
create policy "garden_states_insert_own" on public.garden_states
  for insert with check (auth.uid() = user_id);
create policy "garden_states_update_own" on public.garden_states
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.get_garden_state()
returns public.garden_states
language plpgsql security invoker set search_path = ''
as $$
declare g public.garden_states;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  insert into public.garden_states (user_id) values (auth.uid())
    on conflict (user_id) do nothing;
  select * into g from public.garden_states where user_id = auth.uid();
  return g;
end;
$$;
revoke all on function public.get_garden_state() from public, anon;
grant execute on function public.get_garden_state() to authenticated;

-- 展示版澆水同時給予直接 XP，跟「每日挑戰：澆水」各自累計，維持原本雙重獎勵的設計。
create or replace function public.water_plant()
returns public.garden_states
language plpgsql security invoker set search_path = ''
as $$
declare g public.garden_states;
begin
  perform public.get_garden_state();
  update public.garden_states
    set water_count = water_count + 1, updated_at = now()
    where user_id = auth.uid()
    returning * into g;
  perform public.award_xp(15);
  return g;
end;
$$;
revoke all on function public.water_plant() from public, anon;
grant execute on function public.water_plant() to authenticated;

create or replace function public.set_furniture(p_key text, p_value boolean)
returns public.garden_states
language plpgsql security invoker set search_path = ''
as $$
declare g public.garden_states;
begin
  if p_key not in ('shelf','desk','lamp') then raise exception '不支援的家具'; end if;
  perform public.get_garden_state();
  update public.garden_states
    set furniture = jsonb_set(furniture, array[p_key], to_jsonb(p_value)), updated_at = now()
    where user_id = auth.uid()
    returning * into g;
  return g;
end;
$$;
revoke all on function public.set_furniture(text, boolean) from public, anon;
grant execute on function public.set_furniture(text, boolean) to authenticated;

-- 兌換當下檢查尚未兌換且 XP 足夠，避免雙分頁重複扣款。
create or replace function public.claim_reward(p_index integer, p_cost integer)
returns public.garden_states
language plpgsql security invoker set search_path = ''
as $$
declare g public.garden_states; current_xp integer;
begin
  if p_index is null or p_index < 0 or p_cost is null or p_cost <= 0
  then raise exception '無效的獎勵'; end if;
  perform public.get_garden_state();
  select xp into current_xp from public.profiles where id = auth.uid();
  select * into g from public.garden_states where user_id = auth.uid() for update;
  if p_index = any(g.claimed_rewards) then raise exception '已經兌換過這個獎勵。'; end if;
  if current_xp < p_cost then raise exception 'XP 不足，無法兌換。'; end if;
  update public.profiles set xp = xp - p_cost where id = auth.uid();
  update public.garden_states
    set claimed_rewards = array_append(claimed_rewards, p_index), updated_at = now()
    where user_id = auth.uid()
    returning * into g;
  return g;
end;
$$;
revoke all on function public.claim_reward(integer, integer) from public, anon;
grant execute on function public.claim_reward(integer, integer) to authenticated;

-- 每日挑戰：一天一列，用臺北時間切日，跟 004 的 get_study_statistics 共用同一套時區邏輯。
create table if not exists public.daily_quests (
  user_id uuid not null references auth.users(id) on delete cascade,
  quest_date date not null,
  completed boolean[] not null default array[false,false,false,false,false],
  joined_room boolean not null default false,
  watered_plant boolean not null default false,
  invited_friend boolean not null default false,
  xp_from_quests integer not null default 0 check (xp_from_quests >= 0),
  primary key (user_id, quest_date)
);
alter table public.daily_quests enable row level security;
create policy "daily_quests_select_own" on public.daily_quests
  for select using (auth.uid() = user_id);
create policy "daily_quests_insert_own" on public.daily_quests
  for insert with check (auth.uid() = user_id);
create policy "daily_quests_update_own" on public.daily_quests
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 五項任務與獎勵對應 main.js 的 questDefs，調整獎勵時兩邊要一起修改：
-- 1.單次專注 25 分鐘(+20) 2.當日累積 2 小時(+40) 3.加入自習室(+20) 4.澆水(+15) 5.邀請好友(+25)
create or replace function public.sync_daily_quests(
  p_joined_room boolean default false,
  p_watered_plant boolean default false,
  p_invited_friend boolean default false
) returns public.daily_quests
language plpgsql security invoker set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
  stats jsonb;
  q public.daily_quests;
  rewards integer[] := array[20,40,20,15,25];
  tests boolean[];
  i integer;
  gained integer := 0;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  insert into public.daily_quests (user_id, quest_date)
    values (auth.uid(), today)
    on conflict (user_id, quest_date) do nothing;
  update public.daily_quests set
    joined_room = joined_room or p_joined_room,
    watered_plant = watered_plant or p_watered_plant,
    invited_friend = invited_friend or p_invited_friend
    where user_id = auth.uid() and quest_date = today
    returning * into q;

  stats := public.get_study_statistics(today, today + 1, null);
  tests := array[
    coalesce((stats->>'todayLongestSeconds')::numeric, 0) >= 1500,
    coalesce((stats->>'todaySeconds')::numeric, 0) >= 7200,
    q.joined_room,
    q.watered_plant,
    q.invited_friend
  ];
  for i in 1..5 loop
    if tests[i] and not q.completed[i] then
      q.completed[i] := true;
      gained := gained + rewards[i];
    end if;
  end loop;
  if gained > 0 then
    update public.daily_quests
      set completed = q.completed, xp_from_quests = xp_from_quests + gained
      where user_id = auth.uid() and quest_date = today
      returning * into q;
    perform public.award_xp(gained);
  end if;
  return q;
end;
$$;
revoke all on function public.sync_daily_quests(boolean, boolean, boolean) from public, anon;
grant execute on function public.sync_daily_quests(boolean, boolean, boolean) to authenticated;

commit;

-- 檢查：以下應全部為 true（authenticated 可執行）、false（anon 不可執行）。
select
  has_function_privilege('authenticated', 'public.award_xp(integer)', 'execute') as xp_ok,
  has_function_privilege('authenticated', 'public.water_plant()', 'execute') as water_ok,
  has_function_privilege('authenticated', 'public.set_furniture(text,boolean)', 'execute') as furniture_ok,
  has_function_privilege('authenticated', 'public.claim_reward(integer,integer)', 'execute') as claim_ok,
  has_function_privilege('authenticated', 'public.sync_daily_quests(boolean,boolean,boolean)', 'execute') as quests_ok,
  has_function_privilege('anon', 'public.award_xp(integer)', 'execute') as xp_anon_should_be_false;
