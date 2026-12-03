-- Keep recoverable snapshots for the fixed Mickey Football Club workspace.
-- This protects against accidental empty/overwritten team payloads. Supabase's
-- own project backups are still required to recover a dropped database/project.

create table if not exists public.team_state_backups (
  backup_id uuid primary key default gen_random_uuid(),
  workspace_key text not null default 'mfc-single-club',
  team_id uuid not null,
  revision bigint not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  actor_id uuid
);

create index if not exists team_state_backups_team_created_idx
  on public.team_state_backups (team_id, created_at desc, backup_id desc);

alter table public.team_state_backups enable row level security;
revoke all on public.team_state_backups from public, anon, authenticated;

create or replace function public.capture_team_state_backup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_should_backup boolean;
begin
  if tg_op = 'DELETE' then
    v_should_backup := true;
  else
    v_should_backup := old.payload is distinct from new.payload;
  end if;

  if v_should_backup then
    insert into public.team_state_backups (
      workspace_key, team_id, revision, payload, actor_id
    ) values (
      'mfc-single-club', old.team_id, old.revision, old.payload, auth.uid()
    );

    delete from public.team_state_backups b
    where b.team_id = old.team_id
      and b.backup_id in (
        select backup_id
        from public.team_state_backups
        where team_id = old.team_id
        order by created_at desc, backup_id desc
        offset 100
      );
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.capture_team_state_backup() from public, anon, authenticated;
drop trigger if exists capture_team_state_backup on public.team_state;
create trigger capture_team_state_backup
before update or delete on public.team_state
for each row execute function public.capture_team_state_backup();

create or replace function public.list_team_state_backups(p_team_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_backups jsonb;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'MEMBER_LOGIN_REQUIRED' using errcode = '42501';
  end if;
  if not public.is_team_member(p_team_id) then
    raise exception 'TEAM_ACCESS_DENIED' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', backup_id,
    'teamId', team_id,
    'revision', revision,
    'savedAt', created_at,
    'eventCount', case
      when jsonb_typeof(payload->'events') = 'array'
        then jsonb_array_length(payload->'events')
      else 0
    end
  ) order by created_at desc, backup_id desc), '[]'::jsonb)
  into v_backups
  from (
    select backup_id, team_id, revision, created_at, payload
    from public.team_state_backups
    where workspace_key = 'mfc-single-club'
      and team_id = p_team_id
    order by created_at desc, backup_id desc
    limit 100
  ) recent;
  return v_backups;
end;
$$;

drop function if exists public.restore_team_state_backup(uuid, uuid);
create or replace function public.restore_team_state_backup(
  p_team_id uuid,
  p_backup_id uuid,
  p_expected_revision bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
  v_current_revision bigint;
  v_revision bigint;
  v_updated_at timestamptz;
  v_window_started timestamptz;
  v_write_count integer;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'MEMBER_LOGIN_REQUIRED' using errcode = '42501';
  end if;
  if not public.is_team_member(p_team_id) then
    raise exception 'TEAM_ACCESS_DENIED' using errcode = '42501';
  end if;

  if to_regclass('public.workspace_write_limits') is not null then
    insert into public.workspace_write_limits(user_id, window_started, write_count)
    values (auth.uid(), now(), 1)
    on conflict (user_id) do update
    set window_started = case
          when public.workspace_write_limits.window_started < now() - interval '1 minute'
            then excluded.window_started
          else public.workspace_write_limits.window_started
        end,
        write_count = case
          when public.workspace_write_limits.window_started < now() - interval '1 minute'
            then 1
          else public.workspace_write_limits.write_count + 1
        end
    returning window_started, write_count into v_window_started, v_write_count;
    if v_write_count > 60 then
      raise exception 'RATE_LIMIT' using errcode = 'P0001';
    end if;
  end if;

  select payload into v_payload
  from public.team_state_backups
  where backup_id = p_backup_id
    and workspace_key = 'mfc-single-club'
    and team_id = p_team_id;
  if not found then
    raise exception 'BACKUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  select revision into v_current_revision
  from public.team_state
  where team_id = p_team_id
  for update;
  if found and p_expected_revision is not null and v_current_revision <> p_expected_revision then
    raise exception 'STATE_CONFLICT' using errcode = '40001';
  end if;

  insert into public.team_state (team_id, payload, revision, updated_at)
  values (p_team_id, v_payload, 1, now())
  on conflict (team_id) do update
    set payload = excluded.payload,
        revision = public.team_state.revision + 1,
        updated_at = now()
  returning revision, updated_at into v_revision, v_updated_at;

  return jsonb_build_object('revision', v_revision, 'updatedAt', v_updated_at);
end;
$$;

revoke all on function public.list_team_state_backups(uuid) from public, anon;
revoke all on function public.restore_team_state_backup(uuid, uuid, bigint) from public, anon;
grant execute on function public.list_team_state_backups(uuid) to authenticated;
grant execute on function public.restore_team_state_backup(uuid, uuid, bigint) to authenticated;

notify pgrst, 'reload schema';
