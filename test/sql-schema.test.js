const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const schemaSql = fs.readFileSync(path.join(root, "supabase/schema.sql"), "utf8");
const guestMigrationSql = fs.readFileSync(
  path.join(root, "supabase/single-club-guest-migration.sql"),
  "utf8",
);
const backupsSql = fs.readFileSync(
  path.join(root, "supabase/state-backups.sql"),
  "utf8",
);

function extractFunction(sql, name) {
  const re = new RegExp(
    `create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`,
  );
  const match = sql.match(re);
  return match ? match[0] : "";
}

test("schema.sql is idempotent and includes all guest and backup objects without drift", () => {
  assert.match(schemaSql, /drop policy if exists "team members can view their workspace"/);
  assert.match(schemaSql, /drop policy if exists "members can view their team roster"/);
  assert.match(schemaSql, /drop policy if exists "members can read shared team state"/);
  assert.match(schemaSql, /create table if not exists public\.team_state_backups/);
  assert.match(schemaSql, /create trigger capture_team_state_backup/);

  for (const fn of [
    "redact_guest_payload",
    "protect_member_fields",
    "remove_placeholder_member",
    "get_or_create_club",
    "save_team_state",
  ]) {
    const inSchema = extractFunction(schemaSql, fn);
    const inMigration = extractFunction(guestMigrationSql, fn);
    assert.ok(inSchema, `schema.sql missing ${fn}`);
    assert.equal(inSchema, inMigration, `drift between schema.sql and single-club-guest-migration.sql for ${fn}`);
  }

  for (const fn of [
    "capture_team_state_backup",
    "list_team_state_backups",
    "restore_team_state_backup",
  ]) {
    const inSchema = extractFunction(schemaSql, fn);
    const inBackups = extractFunction(backupsSql, fn);
    assert.ok(inSchema, `schema.sql missing ${fn}`);
    assert.equal(inSchema, inBackups, `drift between schema.sql and state-backups.sql for ${fn}`);
  }
});

test("protect_member_fields matches players by userId first, blocks guest deletion of protected members, and guards MVP votes", () => {
  const fn = extractFunction(schemaSql, "protect_member_fields");
  assert.match(fn, /where value->>'userId' = v_incoming_user_id/);
  assert.doesNotMatch(fn, /v_old_name text;/);
  assert.match(fn, /Prevent guests from deleting registered\/paid members/);
  assert.match(fn, /mvpVotes/);
  assert.match(fn, /voterId/);
});

test("get_or_create_club uses a fast read path before advisory locking or updating team_spaces", () => {
  const fn = extractFunction(schemaSql, "get_or_create_club");
  const fastSelectIdx = fn.indexOf("select * into v_team");
  const lockIdx = fn.indexOf("pg_advisory_xact_lock");
  assert.ok(fastSelectIdx > -1 && lockIdx > fastSelectIdx);
  assert.match(fn, /if not found or v_team\.name is distinct from 'MICKEY FOOTBALL CLUB'/);
  assert.match(fn, /not v_guest and v_team\.owner_id = v_user/);
});

test("restore_team_state_backup supports optional optimistic concurrency and rate limits", () => {
  const fn = extractFunction(backupsSql, "restore_team_state_backup");
  assert.match(fn, /p_expected_revision bigint default null/);
  assert.match(fn, /STATE_CONFLICT/);
  assert.match(fn, /workspace_write_limits/);
  assert.match(backupsSql, /grant execute on function public\.restore_team_state_backup\(uuid, uuid, bigint\) to authenticated;/);
});
