const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const source = fs.readFileSync(
  path.join(__dirname, "..", "shared-store.js"),
  "utf8",
);

function boot(fetchImpl) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://mfc.test/",
    runScripts: "outside-only",
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = fetchImpl;
  dom.window.eval(source);
  return dom;
}

function jsonResponse(payload, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => JSON.stringify(payload),
  };
}

test("shared store authenticates and writes payload through revisioned RPC only", async () => {
  const calls = [];
  let revision = 0;
  const dom = boot(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/auth/v1/token?grant_type=password")) {
      return jsonResponse({
        access_token: "member-jwt",
        refresh_token: "refresh-token",
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (String(url).endsWith("/rpc/get_or_create_club")) {
      return jsonResponse({
        id: "team-1",
        name: "MICKEY FOOTBALL CLUB",
        payload: { events: [] },
        revision: 0,
      });
    }
    if (String(url).endsWith("/rpc/save_team_state")) {
      revision += 1;
      return jsonResponse({ revision, updatedAt: new Date().toISOString() });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  assert.equal(shared.isConfigured(), true);
  await shared.signIn("member@example.com", "password123");
  const payload = { events: [{ id: "e1", title: "共有予定" }] };
  const team = await shared.ensureClub();
  assert.equal(team.id, "team-1");
  const saved = await shared.saveTeamState(payload);
  assert.equal(saved.revision, 1);

  const rpcCall = calls.find((call) =>
    call.url.endsWith("/rpc/save_team_state"),
  );
  assert.equal(rpcCall.options.headers.Authorization, "Bearer member-jwt");
  assert.equal(rpcCall.options.headers.apikey, "public-anon-key");
  assert.equal(JSON.parse(rpcCall.options.body).p_expected_revision, 0);
  assert.equal(dom.window.localStorage.getItem("playbook_mvp_v1"), null);
  assert.ok(dom.window.localStorage.getItem("mfc_auth_session_v1"));
  assert.equal(dom.window.localStorage.getItem("mfc_active_team_v1"), "team-1");
  dom.window.close();
});

test("shared store reports a revision conflict without overwriting local app data", async () => {
  const dom = boot(async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=password")) {
      return jsonResponse({
        access_token: "member-jwt",
        refresh_token: "refresh-token",
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (String(url).endsWith("/rpc/get_or_create_club")) {
      return jsonResponse({
        id: "team-1",
        name: "MICKEY FOOTBALL CLUB",
        payload: { events: [] },
        revision: 5,
      });
    }
    if (String(url).endsWith("/rpc/save_team_state")) {
      return jsonResponse({ code: "40001", message: "STATE_CONFLICT" }, 409);
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  await shared.loadTeam("team-1");
  await assert.rejects(
    shared.saveTeamState({ events: [{ id: "stale" }] }),
    /STATE_CONFLICT/,
  );
  assert.equal(dom.window.localStorage.getItem("playbook_mvp_v1"), null);
  dom.window.close();
});

test("guest signs in anonymously and loads the single fixed club workspace", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/signup")) {
      return jsonResponse({
        access_token: "guest-jwt",
        refresh_token: "guest-refresh",
        user: {
          id: "guest-1",
          is_anonymous: true,
          user_metadata: { full_name: "ゲスト" },
        },
      });
    }
    if (String(url).endsWith("/rpc/get_or_create_club")) {
      return jsonResponse({
        id: "fixed-club",
        name: "MICKEY FOOTBALL CLUB",
        payload: { events: [] },
        revision: 0,
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signInAnonymously();
  assert.equal(shared.isAnonymous(), true);
  const club = await shared.ensureClub();
  assert.equal(club.id, "fixed-club");
  assert.equal(club.name, "MICKEY FOOTBALL CLUB");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    data: { full_name: "ゲスト" },
  });
  assert.equal(
    dom.window.localStorage.getItem("mfc_active_team_v1"),
    "fixed-club",
  );
  dom.window.close();
});

test("updates the authenticated member display name in user metadata", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/auth/v1/token?grant_type=password"))
      return jsonResponse({
        access_token: "member-jwt",
        refresh_token: "refresh-token",
        user: { id: "user-1", email: "member@example.com" },
      });
    if (String(url).endsWith("/auth/v1/user"))
      return jsonResponse({
        id: "user-1",
        email: "member@example.com",
        user_metadata: { full_name: "New Name" },
      });
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  const user = await shared.updateDisplayName("  New Name  ");
  const update = calls.find((call) => call.url.endsWith("/auth/v1/user"));
  assert.equal(update.options.method, "PUT");
  assert.equal(update.options.headers.Authorization, "Bearer member-jwt");
  assert.deepEqual(JSON.parse(update.options.body), {
    data: { full_name: "New Name" },
  });
  assert.equal(user.user_metadata.full_name, "New Name");
  assert.equal(shared.getSession().user.user_metadata.full_name, "New Name");
  dom.window.close();
});

test("lists and restores only through authenticated backup RPC endpoints", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/auth/v1/token?grant_type=password"))
      return jsonResponse({
        access_token: "member-jwt",
        refresh_token: "refresh-token",
        user: { id: "user-1", email: "member@example.com" },
      });
    if (String(url).endsWith("/rpc/list_team_state_backups"))
      return jsonResponse([{ id: "backup-1", eventCount: 3 }]);
    if (String(url).endsWith("/rpc/restore_team_state_backup"))
      return jsonResponse({ revision: 8 });
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  assert.equal(
    JSON.stringify(await shared.listStateBackups("team-1")),
    JSON.stringify([{ id: "backup-1", eventCount: 3 }]),
  );
  assert.equal(
    JSON.stringify(await shared.restoreStateBackup("team-1", "backup-1")),
    JSON.stringify({ revision: 8 }),
  );
  const listCall = calls.find((call) =>
    call.url.endsWith("/rpc/list_team_state_backups"),
  );
  const restoreCall = calls.find((call) =>
    call.url.endsWith("/rpc/restore_team_state_backup"),
  );
  assert.equal(listCall.options.headers.Authorization, "Bearer member-jwt");
  assert.deepEqual(JSON.parse(listCall.options.body), { p_team_id: "team-1" });
  assert.deepEqual(JSON.parse(restoreCall.options.body), {
    p_team_id: "team-1",
    p_backup_id: "backup-1",
  });
  dom.window.close();
});

test("refreshes an expired session before calling a shared RPC", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    const path = String(url);
    calls.push({ path, options });
    if (path.includes("/auth/v1/token?grant_type=password"))
      return jsonResponse({
        access_token: "old-access-token",
        refresh_token: "old-refresh-token",
        expires_at: 1,
        user: { id: "user-1", email: "member@example.com" },
      });
    if (path.includes("/auth/v1/token?grant_type=refresh_token"))
      return jsonResponse({
        access_token: "fresh-access-token",
        refresh_token: "fresh-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "user-1", email: "member@example.com" },
      });
    if (path.endsWith("/rpc/get_or_create_club")) {
      assert.equal(options.headers.Authorization, "Bearer fresh-access-token");
      return jsonResponse({ id: "team-1", revision: 0, payload: { events: [] } });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  await shared.ensureClub();
  assert.equal(
    calls.filter(({ path }) => path.includes("grant_type=refresh_token")).length,
    1,
  );
  assert.equal(shared.getSession().refresh_token, "fresh-refresh-token");
  dom.window.close();
});

test("keeps the session after a transient refresh failure so the user can retry", async () => {
  let failRefresh = true;
  const dom = boot(async (url) => {
    const path = String(url);
    if (path.includes("/auth/v1/token?grant_type=password"))
      return jsonResponse({
        access_token: "old-access-token",
        refresh_token: "old-refresh-token",
        expires_at: 1,
        user: { id: "user-1", email: "member@example.com" },
      });
    if (path.includes("/auth/v1/token?grant_type=refresh_token")) {
      if (failRefresh) {
        failRefresh = false;
        return jsonResponse({ message: "Temporary service outage" }, 503);
      }
      return jsonResponse({
        access_token: "fresh-access-token",
        refresh_token: "fresh-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (path.endsWith("/rpc/get_or_create_club"))
      return jsonResponse({ id: "team-1", revision: 0, payload: { events: [] } });
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  await assert.rejects(shared.ensureClub(), /Temporary service outage/);
  assert.equal(shared.getSession().refresh_token, "old-refresh-token");
  assert.ok(dom.window.localStorage.getItem("mfc_auth_session_v1"));
  await shared.ensureClub();
  assert.equal(shared.getSession().refresh_token, "fresh-refresh-token");
  dom.window.close();
});

test("sends password recovery emails and updates a password with the recovery access token", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return jsonResponse({});
  });
  const shared = dom.window.MFCShared;
  await shared.requestPasswordReset(
    "member@example.com",
    "https://playbook.example/reset",
  );
  await shared.updatePassword("new-password-123", "recovery-access-token");
  assert.equal(calls[0].url, "https://mickey.supabase.co/auth/v1/recover");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    email: "member@example.com",
    redirect_to: "https://playbook.example/reset",
  });
  assert.equal(calls[1].url, "https://mickey.supabase.co/auth/v1/user");
  assert.equal(calls[1].options.method, "PUT");
  assert.equal(calls[1].options.headers.Authorization, "Bearer recovery-access-token");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    password: "new-password-123",
  });
  dom.window.close();
});

test("cannot update a password without an access token", async () => {
  const dom = boot(async () => jsonResponse({}));
  await assert.rejects(
    dom.window.MFCShared.updatePassword("new-password-123"),
    /再設定リンクが無効/,
  );
  dom.window.close();
});

test("refreshes expired JWT on 401 for both RPC and updateDisplayName, deduplicating concurrent refreshes", async () => {
  let refreshCount = 0;
  let displayNameAttempts = 0;
  let rpcAttempts = 0;
  const dom = boot(async (url, options = {}) => {
    const target = String(url);
    if (target.includes("/auth/v1/token?grant_type=password")) {
      return jsonResponse({
        access_token: "expired-jwt",
        refresh_token: "refresh-1",
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (target.includes("/auth/v1/token?grant_type=refresh_token")) {
      refreshCount += 1;
      return jsonResponse({
        access_token: "fresh-jwt",
        refresh_token: "refresh-2",
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (target.endsWith("/rpc/get_or_create_club")) {
      rpcAttempts += 1;
      if (options.headers.Authorization === "Bearer expired-jwt") {
        return jsonResponse({ message: "JWT expired" }, 401);
      }
      return jsonResponse({
        id: "club-1",
        name: "MICKEY FOOTBALL CLUB",
        payload: { events: [] },
        revision: 3,
      });
    }
    if (target.endsWith("/auth/v1/user")) {
      displayNameAttempts += 1;
      if (options.headers.Authorization === "Bearer expired-jwt") {
        return jsonResponse({ message: "JWT expired" }, 401);
      }
      return jsonResponse({
        id: "user-1",
        email: "member@example.com",
        user_metadata: { full_name: "Refreshed Name" },
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  const [club, user] = await Promise.all([
    shared.ensureClub(),
    shared.updateDisplayName("Refreshed Name"),
  ]);
  assert.equal(refreshCount, 1);
  assert.equal(rpcAttempts, 2);
  assert.equal(displayNameAttempts, 2);
  assert.equal(club.id, "club-1");
  assert.equal(user.user_metadata.full_name, "Refreshed Name");
  assert.equal(shared.getSession().access_token, "fresh-jwt");
  dom.window.close();
});

test("clears local session on signOut even when logout fetch fails, and verifies token_hash recovery", async () => {
  const calls = [];
  const dom = boot(async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target.includes("/auth/v1/token?grant_type=password")) {
      return jsonResponse({
        access_token: "member-jwt",
        refresh_token: "refresh-token",
        user: { id: "user-1", email: "member@example.com" },
      });
    }
    if (target.endsWith("/auth/v1/logout")) {
      throw new Error("Network down");
    }
    if (target.endsWith("/auth/v1/verify")) {
      return jsonResponse({ access_token: "pkce-recovery-jwt" });
    }
    if (target.endsWith("/rpc/restore_team_state_backup")) {
      return jsonResponse({ revision: 9 });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const shared = dom.window.MFCShared;
  await shared.signIn("member@example.com", "password123");
  await shared.restoreStateBackup("team-1", "backup-2", 8);
  const restoreCall = calls.find((c) =>
    c.target.endsWith("/rpc/restore_team_state_backup"),
  );
  assert.deepEqual(JSON.parse(restoreCall.options.body), {
    p_team_id: "team-1",
    p_backup_id: "backup-2",
    p_expected_revision: 8,
  });

  await shared.signOut();
  assert.equal(shared.getSession(), null);
  assert.equal(dom.window.localStorage.getItem("mfc_auth_session_v1"), null);

  const verified = await shared.verifyRecoveryTokenHash("hash-123");
  assert.equal(verified.access_token, "pkce-recovery-jwt");
  dom.window.close();
});

test("supabase-config disables production DB on localhost by default unless opted in", () => {
  const configSource = fs.readFileSync(
    path.join(__dirname, "..", "supabase-config.js"),
    "utf8",
  );
  const localDom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost:3000/",
    runScripts: "outside-only",
  });
  localDom.window.eval(configSource);
  assert.equal(localDom.window.MFC_SUPABASE_CONFIG.url, "");
  assert.equal(localDom.window.MFC_SUPABASE_CONFIG.anonKey, "");
  localDom.window.close();

  const optInDom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost:3000/?shared=1",
    runScripts: "outside-only",
  });
  optInDom.window.eval(configSource);
  assert.match(optInDom.window.MFC_SUPABASE_CONFIG.url, /^https:\/\//);
  optInDom.window.close();

  const prodDom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://playbook.vercel.app/",
    runScripts: "outside-only",
  });
  prodDom.window.eval(configSource);
  assert.match(prodDom.window.MFC_SUPABASE_CONFIG.url, /^https:\/\//);
  prodDom.window.close();
});
