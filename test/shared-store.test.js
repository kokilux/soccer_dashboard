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
    if (String(url).endsWith("/rpc/create_team")) {
      return jsonResponse({
        id: "team-1",
        name: "Mickey Football Club",
        inviteCode: "ABCDE12345",
        payload: JSON.parse(options.body).p_payload,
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
  const team = await shared.createTeam("Mickey Football Club", payload);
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
    if (String(url).endsWith("/rpc/get_team_snapshot")) {
      return jsonResponse({
        id: "team-1",
        name: "Mickey Football Club",
        inviteCode: "ABCDE12345",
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
