-- Mickey Football Club shared workspace (Supabase / PostgreSQL)
-- Run this once in Supabase SQL Editor for a fresh project. Safe to re-run.
-- Includes the single-club guest model and automatic state backups.

create table if not exists public.team_spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id uuid not null references public.team_spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create table if not exists public.team_state (
  team_id uuid primary key references public.team_spaces(id) on delete cascade,
  payload jsonb not null default '{"events":[],"teamMembers":[]}'::jsonb,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

create index if not exists team_members_user_idx on public.team_members(user_id);

alter table public.team_spaces enable row level security;
alter table public.team_members enable row level security;
alter table public.team_state enable row level security;

create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members
    where team_id = p_team_id and user_id = auth.uid()
  );
$$;

revoke all on function public.is_team_member(uuid) from public, anon;
grant execute on function public.is_team_member(uuid) to authenticated;

drop policy if exists "team members can view their workspace" on public.team_spaces;
create policy "team members can view their workspace"
on public.team_spaces for select to authenticated
using (public.is_team_member(id));

drop policy if exists "members can view their team roster" on public.team_members;
create policy "members can view their team roster"
on public.team_members for select to authenticated
using (public.is_team_member(team_id));

drop policy if exists "members can read shared team state" on public.team_state;
create policy "members can read shared team state"
on public.team_state for select to authenticated
using (public.is_team_member(team_id));

revoke all on public.team_spaces, public.team_members, public.team_state from anon, authenticated;

-- Single-club guest workspace (synced with supabase/single-club-guest-migration.sql)
create table if not exists public.workspace_write_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null default now(),
  write_count integer not null default 0
);
alter table public.workspace_write_limits enable row level security;
revoke all on public.workspace_write_limits from public, anon, authenticated;

create or replace function public.redact_guest_payload(p_payload jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_events jsonb;
  v_event jsonb;
  v_player jsonb;
  v_players jsonb;
begin
  v_events := '[]'::jsonb;
  for v_event in
    select value
    from jsonb_array_elements(
      case when jsonb_typeof(coalesce(p_payload->'events', '[]'::jsonb)) = 'array'
        then coalesce(p_payload->'events', '[]'::jsonb) else '[]'::jsonb end
    )
  loop
    v_players := '[]'::jsonb;
    for v_player in
      select value from jsonb_array_elements(
        case when jsonb_typeof(coalesce(v_event->'players', '[]'::jsonb)) = 'array'
          then coalesce(v_event->'players', '[]'::jsonb) else '[]'::jsonb end
      )
    loop
      if jsonb_typeof(v_player) = 'object' then
        v_player := (v_player - 'userId' - 'paid') || jsonb_build_object('paid', false);
      else
        v_player := jsonb_build_object('name', v_player #>> '{}', 'paid', false);
      end if;
      v_players := v_players || jsonb_build_array(v_player);
    end loop;
    v_event := jsonb_set(v_event, '{players}', v_players, true);
    v_event := jsonb_set(v_event, '{expenses}', '[]'::jsonb, true);
    v_events := v_events || jsonb_build_array(v_event);
  end loop;
  return jsonb_set(coalesce(p_payload, '{}'::jsonb), '{events}', v_events, true);
end;
$$;

create or replace function public.protect_member_fields(
  p_old_payload jsonb,
  p_new_payload jsonb,
  p_actor uuid,
  p_guest boolean
)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_events jsonb := '[]'::jsonb;
  v_event jsonb;
  v_old_event jsonb;
  v_player jsonb;
  v_old_player jsonb;
  v_players jsonb;
  v_expenses jsonb;
  v_votes jsonb;
  v_vote jsonb;
  v_event_id text;
  v_player_name text;
  v_old_user_id text;
  v_incoming_user_id text;
begin
  for v_event in
    select value
    from jsonb_array_elements(
      case when jsonb_typeof(coalesce(p_new_payload->'events', '[]'::jsonb)) = 'array'
        then coalesce(p_new_payload->'events', '[]'::jsonb) else '[]'::jsonb end
    )
  loop
    v_event_id := v_event->>'id';
    v_old_event := null;
    select value into v_old_event
    from jsonb_array_elements(
      case when jsonb_typeof(coalesce(p_old_payload->'events', '[]'::jsonb)) = 'array'
        then coalesce(p_old_payload->'events', '[]'::jsonb) else '[]'::jsonb end
    )
    where value->>'id' = v_event_id
    limit 1;

    v_players := '[]'::jsonb;
    for v_player in
      select value
      from jsonb_array_elements(
        case when jsonb_typeof(coalesce(v_event->'players', '[]'::jsonb)) = 'array'
          then coalesce(v_event->'players', '[]'::jsonb) else '[]'::jsonb end
      )
    loop
      if jsonb_typeof(v_player) <> 'object' then
        v_player := jsonb_build_object('name', v_player #>> '{}');
      end if;
      v_player_name := v_player->>'name';
      v_incoming_user_id := nullif(v_player->>'userId', '');
      v_old_player := null;
      if v_old_event is not null then
        -- Match by userId first so display-name changes preserve paid status.
        if v_incoming_user_id is not null then
          select value into v_old_player
          from jsonb_array_elements(
            case when jsonb_typeof(coalesce(v_old_event->'players', '[]'::jsonb)) = 'array'
              then coalesce(v_old_event->'players', '[]'::jsonb) else '[]'::jsonb end
          )
          where value->>'userId' = v_incoming_user_id
          limit 1;
        end if;
        if v_old_player is null then
          select value into v_old_player
          from jsonb_array_elements(
            case when jsonb_typeof(coalesce(v_old_event->'players', '[]'::jsonb)) = 'array'
              then coalesce(v_old_event->'players', '[]'::jsonb) else '[]'::jsonb end
          )
          where coalesce(value->>'name', value #>> '{}') = v_player_name
            and (v_incoming_user_id is null or nullif(value->>'userId', '') is null or value->>'userId' = v_incoming_user_id)
          limit 1;
        end if;
      end if;

      if v_old_player is null then
        v_player := v_player - 'userId' - 'paid';
        if not p_guest and v_incoming_user_id = p_actor::text then
          v_player := v_player || jsonb_build_object('userId', p_actor, 'paid', false);
        else
          v_player := v_player || jsonb_build_object('paid', false);
        end if;
      else
        v_old_user_id := nullif(v_old_player->>'userId', '');
        if p_guest or (
          v_old_user_id is distinct from p_actor::text
          and not (
            v_old_user_id is null
            and v_incoming_user_id is not distinct from p_actor::text
          )
        ) then
          v_player := (v_player - 'userId' - 'paid') ||
            jsonb_build_object('paid', coalesce(v_old_player->'paid', 'false'::jsonb));
          if v_old_user_id is not null then
            v_player := v_player || jsonb_build_object('userId', v_old_user_id);
          end if;
        else
          v_player := (v_player - 'userId' - 'paid') ||
            jsonb_build_object(
              'userId', p_actor,
              'paid', coalesce(v_player->'paid', v_old_player->'paid', 'false'::jsonb)
            );
        end if;
      end if;
      v_players := v_players || jsonb_build_array(v_player);
    end loop;

    -- Prevent guests from deleting registered/paid members from an existing event.
    if p_guest and v_old_event is not null then
      for v_old_player in
        select value
        from jsonb_array_elements(
          case when jsonb_typeof(coalesce(v_old_event->'players', '[]'::jsonb)) = 'array'
            then coalesce(v_old_event->'players', '[]'::jsonb) else '[]'::jsonb end
        )
      loop
        if jsonb_typeof(v_old_player) = 'object'
          and (nullif(v_old_player->>'userId', '') is not null or coalesce((v_old_player->>'paid')::boolean, false))
          and not exists (
            select 1
            from jsonb_array_elements(v_players) existing_p
            where (nullif(v_old_player->>'userId', '') is not null and existing_p->>'userId' = v_old_player->>'userId')
               or (nullif(v_old_player->>'userId', '') is null and existing_p->>'name' = v_old_player->>'name')
          )
        then
          v_players := v_players || jsonb_build_array(v_old_player);
        end if;
      end loop;
    end if;

    v_event := jsonb_set(v_event, '{players}', v_players, true);

    if p_guest then
      v_expenses := coalesce(v_old_event->'expenses', '[]'::jsonb);
      v_event := jsonb_set(v_event, '{expenses}', v_expenses, true);
      if v_old_event is not null and v_old_event ? 'mvpVotes' then
        v_event := jsonb_set(v_event, '{mvpVotes}', v_old_event->'mvpVotes', true);
      else
        v_event := v_event - 'mvpVotes';
      end if;
    else
      -- Members may only create/update their own MVP vote; preserve other members' votes.
      v_votes := '[]'::jsonb;
      if v_old_event is not null and jsonb_typeof(v_old_event->'mvpVotes') = 'array' then
        for v_vote in select value from jsonb_array_elements(v_old_event->'mvpVotes')
        loop
          if jsonb_typeof(v_vote) = 'object'
            and nullif(v_vote->>'voterId', '') is not null
            and v_vote->>'voterId' <> p_actor::text
          then
            v_votes := v_votes || jsonb_build_array(v_vote);
          end if;
        end loop;
      end if;
      if jsonb_typeof(v_event->'mvpVotes') = 'array' then
        for v_vote in select value from jsonb_array_elements(v_event->'mvpVotes')
        loop
          if jsonb_typeof(v_vote) = 'object' then
            if nullif(v_vote->>'voterId', '') = p_actor::text then
              v_votes := v_votes || jsonb_build_array(v_vote);
            elsif nullif(v_vote->>'voterId', '') is null
              and v_old_event is not null
              and jsonb_typeof(v_old_event->'mvpVotes') = 'array'
              and exists (
                select 1 from jsonb_array_elements(v_old_event->'mvpVotes') old_v
                where old_v = v_vote
              )
            then
              v_votes := v_votes || jsonb_build_array(v_vote);
            end if;
          end if;
        end loop;
      end if;
      if jsonb_array_length(v_votes) > 0 or (v_event ? 'mvpVotes') then
        v_event := jsonb_set(v_event, '{mvpVotes}', v_votes, true);
      end if;
    end if;

    v_events := v_events || jsonb_build_array(v_event);
  end loop;
  return jsonb_set(coalesce(p_new_payload, '{}'::jsonb), '{events}', v_events, true);
end;
$$;

create or replace function public.remove_placeholder_member(p_payload jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_events jsonb := '[]'::jsonb;
  v_event jsonb;
  v_person jsonb;
  v_players jsonb;
  v_waitlist jsonb;
  v_expenses jsonb;
begin
  for v_event in
    select value
    from jsonb_array_elements(
      case when jsonb_typeof(coalesce(v_payload->'events', '[]'::jsonb)) = 'array'
        then coalesce(v_payload->'events', '[]'::jsonb) else '[]'::jsonb end
    )
  loop
    if v_event->>'organizer' = '健太' then
      v_event := jsonb_set(v_event, '{organizer}', '""'::jsonb, true);
    end if;

    v_players := '[]'::jsonb;
    for v_person in
      select value from jsonb_array_elements(
        case when jsonb_typeof(coalesce(v_event->'players', '[]'::jsonb)) = 'array'
          then coalesce(v_event->'players', '[]'::jsonb) else '[]'::jsonb end
      )
    loop
      if coalesce(v_person->>'name', v_person #>> '{}') <> '健太' then
        v_players := v_players || jsonb_build_array(v_person);
      end if;
    end loop;
    v_event := jsonb_set(v_event, '{players}', v_players, true);

    v_waitlist := '[]'::jsonb;
    for v_person in
      select value from jsonb_array_elements(
        case when jsonb_typeof(coalesce(v_event->'waitlist', '[]'::jsonb)) = 'array'
          then coalesce(v_event->'waitlist', '[]'::jsonb) else '[]'::jsonb end
      )
    loop
      if coalesce(v_person->>'name', v_person #>> '{}') <> '健太' then
        v_waitlist := v_waitlist || jsonb_build_array(v_person);
      end if;
    end loop;
    v_event := jsonb_set(v_event, '{waitlist}', v_waitlist, true);

    v_expenses := '[]'::jsonb;
    for v_person in
      select value from jsonb_array_elements(
        case when jsonb_typeof(coalesce(v_event->'expenses', '[]'::jsonb)) = 'array'
          then coalesce(v_event->'expenses', '[]'::jsonb) else '[]'::jsonb end
      )
    loop
      if jsonb_typeof(v_person) = 'object' and v_person->>'payer' = '健太' then
        v_person := jsonb_set(v_person, '{payer}', '"主催者"'::jsonb, true);
      end if;
      v_expenses := v_expenses || jsonb_build_array(v_person);
    end loop;
    v_event := jsonb_set(v_event, '{expenses}', v_expenses, true);
    v_events := v_events || jsonb_build_array(v_event);
  end loop;

  v_payload := jsonb_set(v_payload, '{events}', v_events, true);
  if v_payload->>'currentUser' = '健太' then
    v_payload := jsonb_set(v_payload, '{currentUser}', '""'::jsonb, true);
  end if;
  v_payload := jsonb_set(v_payload, '{teamMembers}', '[]'::jsonb, true);
  return v_payload;
end;
$$;

revoke all on function public.remove_placeholder_member(jsonb) from public, anon, authenticated;
update public.team_state
set payload = public.remove_placeholder_member(payload),
    revision = revision + 1,
    updated_at = now()
where payload is distinct from public.remove_placeholder_member(payload);

create or replace function public.get_or_create_club()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_team public.team_spaces%rowtype;
  v_state public.team_state%rowtype;
  v_members jsonb;
  v_guest boolean := coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true';
begin
  if v_user is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;

  -- Fast read path: avoid advisory locks and writes on routine 15-second polls.
  select * into v_team
  from public.team_spaces
  order by created_at, id
  limit 1;

  if not found or v_team.name is distinct from 'MICKEY FOOTBALL CLUB' then
    perform pg_advisory_xact_lock(hashtext('mfc-single-club')::bigint);

    select * into v_team
    from public.team_spaces
    order by created_at, id
    limit 1
    for update;

    if not found then
      insert into public.team_spaces(name, owner_id)
      values ('MICKEY FOOTBALL CLUB', v_user)
      returning * into v_team;
    elsif v_team.name is distinct from 'MICKEY FOOTBALL CLUB' then
      update public.team_spaces
      set name = 'MICKEY FOOTBALL CLUB'
      where id = v_team.id
      returning * into v_team;
    end if;
  end if;

  if not exists (
    select 1 from public.team_members
    where team_id = v_team.id and user_id = v_user
  ) then
    insert into public.team_members(team_id, user_id, role)
    values (
      v_team.id,
      v_user,
      case when not v_guest and v_team.owner_id = v_user then 'owner' else 'member' end
    )
    on conflict (team_id, user_id) do nothing;
  end if;

  select * into v_state from public.team_state where team_id = v_team.id;
  if not found then
    insert into public.team_state(team_id, payload)
    values (v_team.id, '{"events":[],"teamMembers":[]}'::jsonb)
    on conflict (team_id) do nothing;
    select * into v_state from public.team_state where team_id = v_team.id;
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object('id', registered.id, 'name', registered.name)
      order by lower(registered.name), registered.id),
    '[]'::jsonb
  ) into v_members
  from (
    select distinct
      u.id,
      coalesce(
        nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
        nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
        'チームメンバー'
      ) as name
    from public.team_members tm
    join auth.users u on u.id = tm.user_id
    where tm.team_id = v_team.id
      and not coalesce(u.is_anonymous, false)
  ) registered;
  return jsonb_build_object(
    'id', v_team.id,
    'name', 'MICKEY FOOTBALL CLUB',
    'payload', case when v_guest then public.redact_guest_payload(v_state.payload) else v_state.payload end,
    'members', v_members,
    'revision', v_state.revision,
    'updatedAt', v_state.updated_at
  );
end;
$$;

create or replace function public.save_team_state(
  p_team_id uuid,
  p_payload jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_payload jsonb;
  v_payload jsonb;
  v_revision bigint;
  v_updated_at timestamptz;
  v_window_started timestamptz;
  v_write_count integer;
  v_guest boolean := coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true';
begin
  if auth.uid() is null or not public.is_team_member(p_team_id) then
    raise exception 'TEAM_ACCESS_DENIED' using errcode = '42501';
  end if;
  if pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 2000000 then
    raise exception 'TEAM_STATE_TOO_LARGE' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload->'events') = 'array'
    and jsonb_array_length(p_payload->'events') > 250 then
    raise exception 'TEAM_EVENT_LIMIT' using errcode = '22023';
  end if;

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

  select payload, revision into v_old_payload, v_revision
  from public.team_state
  where team_id = p_team_id
  for update;
  if not found then raise exception 'TEAM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_revision <> p_expected_revision then
    raise exception 'STATE_CONFLICT' using errcode = '40001';
  end if;
  if v_guest and exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(coalesce(v_old_payload->'events', '[]'::jsonb)) = 'array'
        then coalesce(v_old_payload->'events', '[]'::jsonb) else '[]'::jsonb end
    ) old_event
    where not exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(coalesce(p_payload->'events', '[]'::jsonb)) = 'array'
          then coalesce(p_payload->'events', '[]'::jsonb) else '[]'::jsonb end
      ) new_event
      where new_event->>'id' = old_event.value->>'id'
    )
  ) then
    raise exception 'GUEST_EVENT_DELETE_DENIED' using errcode = '42501';
  end if;

  v_payload := public.protect_member_fields(v_old_payload, coalesce(p_payload, '{}'::jsonb), auth.uid(), v_guest);
  if pg_column_size(v_payload) > 2000000 then
    raise exception 'TEAM_STATE_TOO_LARGE' using errcode = '22023';
  end if;
  update public.team_state
  set payload = v_payload,
      revision = revision + 1,
      updated_at = now()
  where team_id = p_team_id
  returning revision, updated_at into v_revision, v_updated_at;

  return jsonb_build_object('revision', v_revision, 'updatedAt', v_updated_at);
end;
$$;

revoke all on function public.redact_guest_payload(jsonb) from public, anon, authenticated;
revoke all on function public.protect_member_fields(jsonb, jsonb, uuid, boolean) from public, anon, authenticated;
revoke all on function public.get_or_create_club() from public, anon;
revoke all on function public.save_team_state(uuid, jsonb, bigint) from public, anon;
grant execute on function public.get_or_create_club() to authenticated;
grant execute on function public.save_team_state(uuid, jsonb, bigint) to authenticated;

-- Automatic recoverable state backups (synced with supabase/state-backups.sql)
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
