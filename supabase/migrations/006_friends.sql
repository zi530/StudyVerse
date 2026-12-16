-- 前置：profiles、rooms、room_members 已存在（B 直接在 Supabase 建立的基礎表，未提交 migration 檔）。
-- 新增：好友邀請與自習室邀請，取代前端原本寫死的 Amy/Kevin/Yuki 展示名單。
-- 本檔案由前端現有用法（main.js state.friends、roomService.js 的 rooms/room_members 欄位）反推設計，
-- 尤其 room_members 的 (room_id, user_id) 唯一限制、rooms.max_members 欄位名稱，請 B 核對後再執行。
begin;

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_not_self check (requester_id <> addressee_id),
  constraint friend_requests_unique_pair unique (requester_id, addressee_id)
);
alter table public.friend_requests enable row level security;
create policy "friend_requests_select_related" on public.friend_requests
  for select using (auth.uid() = requester_id or auth.uid() = addressee_id);
create policy "friend_requests_insert_as_requester" on public.friend_requests
  for insert with check (auth.uid() = requester_id);
create policy "friend_requests_respond_as_addressee" on public.friend_requests
  for update using (auth.uid() = addressee_id) with check (auth.uid() = addressee_id);
create policy "friend_requests_cancel_own_pending" on public.friend_requests
  for delete using (auth.uid() = requester_id and status = 'pending');

-- 以信箱加好友。對方已經先邀過我時直接視為互相同意，不要求重複確認。
create or replace function public.send_friend_request(p_email text)
returns public.friend_requests
language plpgsql security definer set search_path = ''
as $$
declare
  target_id uuid;
  req public.friend_requests;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select id into target_id from auth.users where email = lower(trim(p_email));
  if target_id is null then raise exception '找不到這個電子郵件的使用者。'; end if;
  if target_id = auth.uid() then raise exception '不能加自己為好友。'; end if;

  select * into req from public.friend_requests
    where (requester_id = auth.uid() and addressee_id = target_id)
       or (requester_id = target_id and addressee_id = auth.uid());
  if found then
    if req.status = 'accepted' then raise exception '已經是好友了。'; end if;
    if req.requester_id = auth.uid() then raise exception '邀請已送出，等待對方確認。'; end if;
    update public.friend_requests set status = 'accepted', responded_at = now()
      where id = req.id returning * into req;
    return req;
  end if;

  insert into public.friend_requests (requester_id, addressee_id)
    values (auth.uid(), target_id)
    returning * into req;
  return req;
end;
$$;
revoke all on function public.send_friend_request(text) from public, anon;
grant execute on function public.send_friend_request(text) to authenticated;

create or replace function public.respond_friend_request(p_id uuid, p_accept boolean)
returns public.friend_requests
language plpgsql security invoker set search_path = ''
as $$
declare req public.friend_requests;
begin
  update public.friend_requests
    set status = case when p_accept then 'accepted' else 'declined' end,
        responded_at = now()
    where id = p_id and addressee_id = auth.uid() and status = 'pending'
    returning * into req;
  if not found then raise exception '邀請不存在或已處理。'; end if;
  return req;
end;
$$;
revoke all on function public.respond_friend_request(uuid, boolean) from public, anon;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;

-- 雙向 accepted 視為好友，附上對方目前狀態方便畫面顯示「專注中」。
create or replace function public.get_friends()
returns table (
  user_id uuid, display_name text, avatar_url text,
  since timestamptz, focus_status text
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.display_name, p.avatar_url, fr.responded_at,
    (select rm.focus_status from public.room_members rm
      where rm.user_id = p.id order by rm.joined_at desc limit 1)
  from public.friend_requests fr
  join public.profiles p
    on p.id = case when fr.requester_id = auth.uid() then fr.addressee_id else fr.requester_id end
  where fr.status = 'accepted'
    and (fr.requester_id = auth.uid() or fr.addressee_id = auth.uid());
$$;
revoke all on function public.get_friends() from public, anon;
grant execute on function public.get_friends() to authenticated;

-- 我送出但對方尚未回應的邀請，以及等我回應的邀請。
create or replace function public.get_friend_requests()
returns table (
  id uuid, direction text, user_id uuid, display_name text, avatar_url text, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select fr.id, 'incoming', p.id, p.display_name, p.avatar_url, fr.created_at
  from public.friend_requests fr join public.profiles p on p.id = fr.requester_id
  where fr.addressee_id = auth.uid() and fr.status = 'pending'
  union all
  select fr.id, 'outgoing', p.id, p.display_name, p.avatar_url, fr.created_at
  from public.friend_requests fr join public.profiles p on p.id = fr.addressee_id
  where fr.requester_id = auth.uid() and fr.status = 'pending';
$$;
revoke all on function public.get_friend_requests() from public, anon;
grant execute on function public.get_friend_requests() to authenticated;

-- 邀請好友加入自習室：邀請人須已是該房間成員，被邀請人可自行接受或拒絕。
create table if not exists public.room_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint room_invites_unique unique (room_id, invitee_id)
);
alter table public.room_invites enable row level security;
create policy "room_invites_select_related" on public.room_invites
  for select using (auth.uid() = inviter_id or auth.uid() = invitee_id);
create policy "room_invites_insert_as_member" on public.room_invites
  for insert with check (
    auth.uid() = inviter_id
    and exists (
      select 1 from public.room_members rm
      where rm.room_id = room_invites.room_id and rm.user_id = auth.uid()
    )
  );
create policy "room_invites_respond_as_invitee" on public.room_invites
  for update using (auth.uid() = invitee_id) with check (auth.uid() = invitee_id);

create or replace function public.get_room_invites()
returns table (
  id uuid, room_id uuid, room_name text, room_code text,
  inviter_id uuid, inviter_name text, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select ri.id, r.id, r.name, r.room_code, p.id, p.display_name, ri.created_at
  from public.room_invites ri
  join public.rooms r on r.id = ri.room_id
  join public.profiles p on p.id = ri.inviter_id
  where ri.invitee_id = auth.uid() and ri.status = 'pending';
$$;
revoke all on function public.get_room_invites() from public, anon;
grant execute on function public.get_room_invites() to authenticated;

-- 接受邀請時檢查房間人數上限並加入成員，和既有 join_room 的檢查邏輯保持一致。
-- 假設 room_members 對 (room_id, user_id) 有唯一限制，若實際欄位或限制名稱不同請調整。
create or replace function public.accept_room_invite(p_id uuid)
returns public.rooms
language plpgsql security definer set search_path = ''
as $$
declare
  inv public.room_invites;
  rm public.rooms;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select * into inv from public.room_invites
    where id = p_id and invitee_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception '邀請不存在或已處理。'; end if;

  select * into rm from public.rooms where id = inv.room_id for update;
  if not found then raise exception '房間已不存在。'; end if;
  if rm.max_members is not null and
    (select count(*) from public.room_members where room_id = rm.id) >= rm.max_members
  then raise exception '房間已滿。'; end if;

  insert into public.room_members (room_id, user_id, role, focus_status)
    values (rm.id, auth.uid(), 'member', 'idle')
    on conflict (room_id, user_id) do nothing;
  update public.room_invites set status = 'accepted', responded_at = now() where id = p_id;
  return rm;
end;
$$;
revoke all on function public.accept_room_invite(uuid) from public, anon;
grant execute on function public.accept_room_invite(uuid) to authenticated;

create or replace function public.decline_room_invite(p_id uuid)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.room_invites set status = 'declined', responded_at = now()
    where id = p_id and invitee_id = auth.uid() and status = 'pending';
  if not found then raise exception '邀請不存在或已處理。'; end if;
end;
$$;
revoke all on function public.decline_room_invite(uuid) from public, anon;
grant execute on function public.decline_room_invite(uuid) to authenticated;

commit;

-- 檢查：以下應全部為 true（authenticated 可執行）、false（anon 不可執行）。
select
  has_function_privilege('authenticated', 'public.send_friend_request(text)', 'execute') as send_ok,
  has_function_privilege('authenticated', 'public.get_friends()', 'execute') as friends_ok,
  has_function_privilege('authenticated', 'public.accept_room_invite(uuid)', 'execute') as accept_ok,
  has_function_privilege('anon', 'public.send_friend_request(text)', 'execute') as send_anon_should_be_false;
