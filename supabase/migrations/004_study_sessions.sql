-- 前置條件：既有 study_sessions、單一 active 唯一索引及會員 RLS 已啟用。
-- 不變動資料欄位、既有權限及狀態限制。以交易鎖避免重複完成。
begin;
create index if not exists study_completed_user_end_idx
on public.study_sessions (user_id, ended_at desc, id desc) where status = 'completed';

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
    -- 首次請求已寫入但回應遺失時，只讀回相同結果，不再更新。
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
  return s;
end;
$$;

-- 半開日期區間 [起日, 迄日)，整段專注歸入臺北時間完成日，週一開始。
create or replace function public.get_study_statistics(
  p_from date default null, p_until date default null, p_subject text default null
) returns jsonb language sql stable security invoker set search_path = ''
as $$
  with calendar as (
    select (now() at time zone 'Asia/Taipei')::date as today
  ), sessions as (
    select subject, duration_seconds as seconds,
      (ended_at at time zone 'Asia/Taipei')::date as day
    from public.study_sessions
    where user_id = auth.uid() and status = 'completed'
      and (p_subject is null or subject = p_subject)
      and (p_from is null or ended_at >= (p_from::timestamp at time zone 'Asia/Taipei'))
      and (p_until is null or ended_at < (p_until::timestamp at time zone 'Asia/Taipei'))
  ), subjects as (
    select subject, sum(seconds) as seconds from sessions group by subject
  ), days as (
    select today - n as day, coalesce(sum(s.seconds),0) as seconds
    from calendar cross join generate_series(0,6) as g(n)
    left join sessions s on s.day = today - n group by today - n
  )
  select jsonb_build_object(
    'today', today,
    'todaySeconds', coalesce(sum(seconds) filter (where day=today),0),
    'todayLongestSeconds', coalesce(max(seconds) filter (where day=today),0),
    'weeklySeconds', coalesce(sum(seconds) filter (where day between
      today - (extract(isodow from today)::integer - 1) and today),0),
    'totalSeconds', coalesce(sum(seconds),0),
    'completedCount', count(seconds),
    'averageSeconds', coalesce(avg(seconds),0),
    'bySubject', coalesce((select jsonb_object_agg(subject,seconds) from subjects),'{}'::jsonb),
    'lastSevenDays', (select jsonb_agg(jsonb_build_object('date',day,'seconds',seconds) order by day) from days)
  ) from calendar left join sessions on true group by today;
$$;

revoke all on function public.finish_study_session(uuid,integer,text) from public, anon;
revoke all on function public.get_study_statistics(date,date,text) from public, anon;
grant execute on function public.finish_study_session(uuid,integer,text) to authenticated;
grant execute on function public.get_study_statistics(date,date,text) to authenticated;
commit;

-- 預期兩列均為 false、false、true。SQL Editor 未登入會員，個人統計請用網站驗證。
select proname, prosecdef as is_definer,
  has_function_privilege('anon',oid,'execute') as anon_execute,
  has_function_privilege('authenticated',oid,'execute') as member_execute
from pg_proc where pronamespace = 'public'::regnamespace
and proname in ('finish_study_session','get_study_statistics');
