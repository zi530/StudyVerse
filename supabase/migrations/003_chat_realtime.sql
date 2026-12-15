-- 在既有五張資料表建立後，以 Supabase SQL Editor 執行一次。
-- 限同房成員取得顯示資訊，不公開完整 profiles，也不需要變更 Publication。
begin;

create or replace function public.get_message_sender_profiles(p_room_id uuid)
returns table (user_id uuid, display_name text, avatar_url text)
language sql stable security definer
set search_path = ''
as $$
  select m.user_id, p.display_name, p.avatar_url
  from public.room_members as m
  join public.profiles as p on p.id = m.user_id
  where m.room_id = p_room_id
    and exists (
      select 1 from public.room_members as me
      where me.room_id = p_room_id and me.user_id = auth.uid()
    );
$$;

revoke all on function public.get_message_sender_profiles(uuid) from public, anon, authenticated;
grant execute on function public.get_message_sender_profiles(uuid) to authenticated;

commit;

-- 檢查兩欄預期分別為 false、true。實際資料請由網站登入後驗證。
select
  has_function_privilege('anon', 'public.get_message_sender_profiles(uuid)', 'execute') as anon_can_execute,
  has_function_privilege('authenticated', 'public.get_message_sender_profiles(uuid)', 'execute') as member_can_execute;
