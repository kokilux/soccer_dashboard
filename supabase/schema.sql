-- Mickey Football Club shared workspace (Supabase / PostgreSQL)
-- Run this once in Supabase SQL Editor before enabling shared mode.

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

create policy "team members can view their workspace"
on public.team_spaces for select to authenticated
using (public.is_team_member(id));

create policy "members can view their team roster"
on public.team_members for select to authenticated
using (public.is_team_member(team_id));

create policy "members can read shared team state"
on public.team_state for select to authenticated
using (public.is_team_member(team_id));

revoke all on public.team_spaces, public.team_members, public.team_state from anon, authenticated;
grant select on public.team_spaces, public.team_members, public.team_state to authenticated;

create or replace function public.create_team(p_name text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_team public.team_spaces%rowtype;
  v_payload jsonb := coalesce(p_payload, '{"events":[],"teamMembers":[]}'::jsonb);
begin
  if v_user is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'TEAM_NAME_REQUIRED' using errcode = '22023';
  end if;
  if pg_column_size(v_payload) > 2000000 then
    raise exception 'TEAM_STATE_TOO_LARGE' using errcode = '22023';
  end if;

  insert into public.team_spaces(name, owner_id)
  values (trim(p_name), v_user)
  returning * into v_team;
  insert into public.team_members(team_id, user_id, role)
  values (v_team.id, v_user, 'owner');
  insert into public.team_state(team_id, payload)
  values (v_team.id, v_payload);

  return jsonb_build_object(
    'id', v_team.id,
    'name', v_team.name,
    'inviteCode', v_team.invite_code,
    'payload', v_payload,
    'revision', 0
  );
end;
$$;

create or replace function public.join_team(p_invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_team public.team_spaces%rowtype;
  v_state public.team_state%rowtype;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into v_team from public.team_spaces
  where invite_code = upper(trim(coalesce(p_invite_code, '')));
  if not found then raise exception 'INVITE_CODE_INVALID' using errcode = '22023'; end if;

  insert into public.team_members(team_id, user_id, role)
  values (v_team.id, v_user, 'member')
  on conflict (team_id, user_id) do nothing;
  select * into v_state from public.team_state where team_id = v_team.id;

  return jsonb_build_object(
    'id', v_team.id,
    'name', v_team.name,
    'inviteCode', v_team.invite_code,
    'payload', v_state.payload,
    'revision', v_state.revision
  );
end;
$$;

create or replace function public.get_team_snapshot(p_team_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team public.team_spaces%rowtype;
  v_state public.team_state%rowtype;
begin
  if auth.uid() is null or not public.is_team_member(p_team_id) then
    raise exception 'TEAM_ACCESS_DENIED' using errcode = '42501';
  end if;
  select * into v_team from public.team_spaces where id = p_team_id;
  select * into v_state from public.team_state where team_id = p_team_id;
  if not found then raise exception 'TEAM_NOT_FOUND' using errcode = 'P0002'; end if;

  return jsonb_build_object(
    'id', v_team.id,
    'name', v_team.name,
    'inviteCode', v_team.invite_code,
    'payload', v_state.payload,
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
  v_revision bigint;
  v_updated_at timestamptz;
begin
  if auth.uid() is null or not public.is_team_member(p_team_id) then
    raise exception 'TEAM_ACCESS_DENIED' using errcode = '42501';
  end if;
  if pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 2000000 then
    raise exception 'TEAM_STATE_TOO_LARGE' using errcode = '22023';
  end if;

  update public.team_state
  set payload = coalesce(p_payload, '{}'::jsonb),
      revision = revision + 1,
      updated_at = now()
  where team_id = p_team_id and revision = p_expected_revision
  returning revision, updated_at into v_revision, v_updated_at;
  if not found then
    raise exception 'STATE_CONFLICT' using errcode = '40001';
  end if;

  return jsonb_build_object('revision', v_revision, 'updatedAt', v_updated_at);
end;
$$;

revoke all on function public.create_team(text, jsonb) from public, anon;
revoke all on function public.join_team(text) from public, anon;
revoke all on function public.get_team_snapshot(uuid) from public, anon;
revoke all on function public.save_team_state(uuid, jsonb, bigint) from public, anon;
grant execute on function public.create_team(text, jsonb) to authenticated;
grant execute on function public.join_team(text) to authenticated;
grant execute on function public.get_team_snapshot(uuid) to authenticated;
grant execute on function public.save_team_state(uuid, jsonb, bigint) to authenticated;
