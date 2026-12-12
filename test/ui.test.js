const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const styles = fs.readFileSync(path.join(root, "design-system.css"), "utf8");
const script = fs.readFileSync(path.join(root, "app.js"), "utf8");
const sharedScript = fs.readFileSync(
  path.join(root, "shared-store.js"),
  "utf8",
);

function boot(storage) {
  const dom = new JSDOM(html, {
    url: "https://playbook.example.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  if (storage) {
    dom.window.localStorage.setItem("playbook_mvp_v1", JSON.stringify(storage));
  }
  dom.window.eval(script);
  return dom;
}

test("removes the old placeholder identity from saved team data", () => {
  const dom = boot({
    currentUser: "健太",
    teamMembers: ["健太", "登録メンバー"],
    events: [
      {
        id: "legacy-placeholder",
        title: "過去の予定",
        type: "練習会",
        date: "2026-12-30T10:00:00+09:00",
        venue: "会場",
        organizer: "健太",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [
          { name: "健太", paid: false },
          { name: "登録メンバー", paid: false },
        ],
        waitlist: [{ name: "健太", paid: false }],
        expenses: [{ label: "立替", amount: 1000, payer: "健太" }],
      },
    ],
  });
  const saved = dom.window.localStorage.getItem("playbook_mvp_v1");
  assert.doesNotMatch(saved, /健太/);
  const state = JSON.parse(saved);
  assert.equal(state.currentUser, "");
  assert.deepEqual(state.teamMembers, []);
  assert.deepEqual(
    state.events[0].players.map((person) => person.name),
    ["登録メンバー"],
  );
  assert.equal(state.events[0].waitlist.length, 0);
  assert.equal(state.events[0].expenses[0].payer, "主催者");
  dom.window.close();
});

test("uses consistent, accessible app navigation and Rakuten-red mobile tab bar", () => {
  const dom = boot();
  const document = dom.window.document;
  const navigation = document.querySelectorAll(".nav-list .nav-item");
  assert.equal(navigation.length, 7);
  assert.equal(document.querySelectorAll(".nav-icon svg").length, 7);
  assert.ok(
    [...navigation].every((item) =>
      item.querySelector(".nav-icon[aria-hidden='true']"),
    ),
  );
  assert.ok(styles.includes("--rakuten-red: #bf0000;"));
  assert.ok(styles.includes("inset: auto 0 0;"));
  assert.ok(
    styles.includes("grid-template-columns: repeat(7, minmax(0, 1fr));"),
  );
  dom.window.close();
});

test("shared sign-in stays stable while the user enters credentials and does not flash the placeholder account", async () => {
  let requestCount = 0;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async () => {
    requestCount++;
    throw new Error("Unexpected automatic auth request");
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  assert.equal(document.body.classList.contains("shared-startup-pending"), true);
  assert.equal(document.querySelector(".app-shell").classList.contains("app-start-hidden"), true);
  assert.equal(document.querySelector(".app-shell").hidden, false);
  document.querySelector("#loginEmail").value = "member@example.com";
  document.querySelector("#loginPassword").value = "example-password";
  await new Promise((resolve) => dom.window.setTimeout(resolve, 40));
  assert.equal(document.querySelector("#loginEmail").value, "member@example.com");
  assert.equal(document.querySelector("#loginPassword").value, "example-password");
  assert.equal(requestCount, 0);
  assert.equal(document.body.classList.contains("shared-startup-pending"), true);
  dom.window.close();
});

test("guest mode joins the shared club and can create shared events without member credentials", async () => {
  const calls = [];
  let revision = 0;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/signup"))
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "guest-jwt",
            refresh_token: "guest-refresh",
            user: {
              id: "guest-1",
              is_anonymous: true,
              user_metadata: { full_name: "ゲスト" },
            },
          }),
      };
    if (String(url).endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            payload: { events: [], teamMembers: ["koki", "旧参加者"] },
            members: [{ id: "member-real", name: "Koki Ota" }],
            revision,
          }),
      };
    if (String(url).endsWith("/rpc/save_team_state"))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  document.querySelector("#sharedGuestMode").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.equal(dom.window.MFCShared.isAnonymous(), true);
  assert.equal(document.querySelector("#sharedGate").hidden, true);
  assert.equal(document.body.classList.contains("shared-guest"), true);
  assert.equal(document.querySelector(".shared-team-gate"), null);
  assert.equal(document.querySelector("#createSharedTeam"), null);
  assert.equal(document.querySelector("#joinSharedTeam"), null);
  assert.equal(document.querySelector("#storageLabel"), null);

  document.querySelector(".home-welcome [data-action='create']").click();
  document.querySelector("#eventForm [name='title']").value = "ゲスト作成予定";
  document.querySelector("#eventForm [name='venue']").value = "練習会場";
  document.querySelector("#saveEvent").click();
  assert.match(
    document.querySelector("#dashboardEvents").textContent,
    /ゲスト作成予定/,
  );
  document.querySelector(".event-card[data-open]").click();
  document.querySelector("#modalRoot [data-action='join']").click();
  assert.deepEqual(
    [...document.querySelectorAll("#modalRoot .member-pick strong")].map(
      (node) => node.textContent,
    ),
    ["Koki Ota"],
  );
  assert.doesNotMatch(
    document.querySelector("#modalRoot").textContent,
    /旧参加者/,
  );
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const saveCall = calls.find((call) =>
    call.url.endsWith("/rpc/save_team_state"),
  );
  assert.ok(saveCall);
  assert.equal(saveCall.options.headers.Authorization, "Bearer guest-jwt");
  assert.ok(
    JSON.parse(saveCall.options.body).p_payload.events.some(
      (event) => event.title === "ゲスト作成予定",
    ),
  );
  assert.equal(dom.window.localStorage.getItem("playbook_mvp_v1"), null);
  assert.equal(dom.window.localStorage.getItem("mfc_guest_data_v1"), null);
  dom.window.close();
});

test("explains a missing guest RPC, offers retry, and separates login from registration", async () => {
  let migrationApplied = false;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/signup"))
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "guest-jwt",
            refresh_token: "guest-refresh",
            user: { id: "guest-1", is_anonymous: true },
          }),
      };
    if (String(url).endsWith("/rpc/get_or_create_club")) {
      if (!migrationApplied)
        return {
          ok: false,
          status: 404,
          text: async () =>
            JSON.stringify({
              code: "PGRST202",
              message:
                "Could not find the function public.get_or_create_club without parameters in the schema cache",
            }),
        };
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            payload: { events: [], teamMembers: [] },
            revision: 0,
          }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  document.querySelector("#sharedGuestMode").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.match(
    document.querySelector(".shared-gate-alert").textContent,
    /データベースの初期設定が必要/,
  );
  assert.match(
    document.querySelector(".shared-gate-alert").textContent,
    /single-club-guest-migration\.sql/,
  );
  assert.ok(document.querySelector("#retrySharedConnection"));
  assert.equal(document.querySelector("#sharedSignupForm").hidden, true);
  document.querySelector("#sharedSignupTab").click();
  assert.equal(document.querySelector("#sharedSignupForm").hidden, false);
  assert.equal(document.querySelector("#sharedLoginForm").hidden, true);
  assert.equal(document.querySelector("#signupDisplayName").required, true);
  document.querySelector("#sharedLoginTab").click();
  assert.equal(document.querySelector("#sharedLoginForm").hidden, false);

  migrationApplied = true;
  document.querySelector("#retrySharedConnection").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.equal(document.querySelector("#sharedGate").hidden, true);
  assert.equal(document.body.classList.contains("shared-guest"), true);
  dom.window.close();
});

test("a signed-in member can view and update only their own payment", async () => {
  const saves = [];
  let revision = 2;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-1",
        email: "member@example.com",
        user_metadata: { full_name: "メンバーA" },
      },
    }),
  );
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            revision,
            payload: {
              events: [
                {
                  id: "pay-event",
                  title: "支払い確認の練習会",
                  type: "練習会",
                  date: "2027-01-20T10:00:00+09:00",
                  venue: "会場",
                  capacity: 10,
                  min: 2,
                  fee: 1000,
                  feeUnit: "人",
                  players: [
                    { name: "メンバーA", userId: "member-1", paid: false },
                    { name: "メンバーB", userId: "member-2", paid: false },
                  ],
                  waitlist: [],
                  expenses: [
                    { label: "会場費", payer: "メンバーA", amount: 2000 },
                  ],
                  routeDestination: "会場",
                  routeEstimate: {
                    fetchedAt: new Date().toISOString(),
                    durationMinutes: 20,
                    distanceKm: 6,
                  },
                },
              ],
              teamMembers: ["メンバーA", "メンバーB"],
            },
          }),
      };
    if (String(url).endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  document.querySelector("#dashboardEvents [data-open='pay-event']").click();
  assert.equal(
    document.querySelectorAll("#modalRoot .payment-check input").length,
    1,
  );
  assert.match(
    document.querySelector("#modalRoot .member-only-data").textContent,
    /本人のみ/,
  );
  const registrationButton = document.querySelector(
    "#modalRoot .member-panel [data-action='join']",
  );
  assert.match(registrationButton.textContent, /参加登録済み/);
  assert.equal(registrationButton.disabled, true);
  const ownPayment = document.querySelector("#modalRoot .payment-check input");
  ownPayment.checked = true;
  ownPayment.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const saved = saves.at(-1).events.find((event) => event.id === "pay-event");
  assert.equal(
    saved.players.find((player) => player.userId === "member-1").paid,
    true,
  );
  assert.equal(
    saved.players.find((player) => player.userId === "member-2").paid,
    false,
  );
  dom.window.close();
});

test("members can update their display name and open automatic backups", async () => {
  const saves = [];
  const calls = [];
  let revision = 4;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-self",
        email: "self@example.com",
        user_metadata: { full_name: "Old Name" },
      },
    }),
  );
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    const path = String(url);
    calls.push({ path, options });
    if (path.endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          id: "club-1",
          name: "MICKEY FOOTBALL CLUB",
          revision,
          payload: {
            events: [{
              id: "own-event", title: "自分の予定", type: "練習会",
              date: "2027-01-20T10:00:00+09:00", venue: "会場",
              capacity: 10, min: 2, fee: 0, feeUnit: "人",
              players: [{ name: "Old Name", userId: "member-self", paid: false }],
              waitlist: [], expenses: [],
            }],
          },
        }),
      };
    if (path.endsWith("/auth/v1/user"))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          id: "member-self", email: "self@example.com",
          user_metadata: { full_name: "New Name" },
        }),
      };
    if (path.endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    if (path.endsWith("/rpc/list_team_state_backups"))
      return { ok: true, status: 200, text: async () => "[]" };
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  document.querySelector("#accountButton").click();
  assert.equal(document.querySelector("#accountDisplayName").value, "Old Name");
  document.querySelector("#accountDisplayName").value = "New Name";
  document.querySelector("#saveDisplayName").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.ok(calls.some(({ path }) => path.endsWith("/auth/v1/user")));
  assert.equal(document.querySelector("#accountButton").textContent, "N");
  assert.equal(
    saves.at(-1).events[0].players[0].name,
    "New Name",
  );
  document.querySelector("#openStateBackups").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.match(document.querySelector("#modalRoot").textContent, /まだバックアップはありません/);
  assert.ok(calls.some(({ path }) => path.endsWith("/rpc/list_team_state_backups")));
  dom.window.close();
});

test("member recovery merges locally saved events into the current shared state", async () => {
  const saves = [];
  let revision = 2;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-self",
        email: "self@example.com",
        user_metadata: { full_name: "Member" },
      },
    }),
  );
  dom.window.localStorage.setItem("playbook_mvp_v1", JSON.stringify({
    currentUser: "Member",
    events: [{
      id: "local-only-event", title: "端末に残った予定", type: "大会",
      date: "2027-02-01T10:00:00+09:00", venue: "会場",
      capacity: 12, min: 8, fee: 0, feeUnit: "チーム",
      players: [], waitlist: [], expenses: [],
    }],
  }));
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          id: "club-1", name: "MICKEY FOOTBALL CLUB", revision,
          payload: { currentUser: "", events: [{
            id: "already-shared-event", title: "共有にある予定", type: "大会",
            date: "2027-01-01T10:00:00+09:00", venue: "共有会場",
            capacity: 12, min: 8, fee: 0, feeUnit: "チーム",
            players: [], waitlist: [], expenses: [],
          }] },
        }),
      };
    if (path.endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 50));
  const document = dom.window.document;
  assert.match(document.querySelector("#modalRoot").textContent, /現在の共有イベントはそのまま残ります/);
  document.querySelector("#restoreLocalDataNow").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const restoredEvents = saves.at(-1).events;
  assert.deepEqual(
    restoredEvents.map((event) => event.id).sort(),
    ["already-shared-event", "local-only-event"],
  );
  assert.match(document.querySelector("#dashboardEvents").textContent, /端末に残った予定/);
  dom.window.close();
});

test("signed-in member gets a self-registration CTA that registers their account directly", async () => {
  const saves = [];
  let revision = 1;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-self",
        email: "self@example.com",
        user_metadata: { full_name: "MFC Member" },
      },
    }),
  );
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            members: [{ id: "member-self", name: "MFC Member" }],
            revision,
            payload: {
              teamMembers: [],
              events: [
                {
                  id: "self-join",
                  title: "参加登録テスト",
                  type: "練習会",
                  date: "2027-01-20T10:00:00+09:00",
                  venue: "練習場",
                  capacity: 10,
                  min: 2,
                  fee: 0,
                  feeUnit: "人",
                  players: [],
                  waitlist: [],
                  expenses: [],
                },
              ],
            },
          }),
      };
    if (String(url).endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  assert.match(
    document.querySelector(
      "#dashboardEvents [data-open='self-join'] .member-registration-badge",
    ).textContent,
    /未登録/,
  );
  document.querySelector("#dashboardEvents [data-open='self-join']").click();
  const actions = document.querySelectorAll("#modalRoot [data-action='join']");
  assert.equal(actions.length, 2);
  assert.ok(
    [...actions].every((button) => /参加登録/.test(button.textContent)),
  );
  actions[0].click();
  assert.equal(document.querySelector("#memberNames"), null);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const savedEvent = saves
    .at(-1)
    .events.find((event) => event.id === "self-join");
  assert.deepEqual(savedEvent.players, [
    { name: "MFC Member", userId: "member-self", paid: false },
  ]);
  assert.match(document.querySelector("#modalRoot").textContent, /MFC Member/);
  assert.match(
    document.querySelector(
      "#dashboardEvents [data-open='self-join'] .member-registration-badge",
    ).textContent,
    /参加登録済み/,
  );
  dom.window.close();
});

test("falls back to member sign-in if Supabase anonymous auth is disabled", async () => {
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async () => ({
    ok: false,
    status: 422,
    text: async () =>
      JSON.stringify({ message: "Anonymous sign-ins are disabled" }),
  });
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  document.querySelector("#sharedGuestMode").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.ok(document.querySelector("#sharedLoginForm"));
  assert.ok(document.querySelector("#sharedGuestMode"));
  assert.match(
    document.querySelector(".shared-gate-alert").textContent,
    /ゲスト利用が無効/,
  );
  assert.match(
    document.querySelector(".shared-gate-alert").textContent,
    /Anonymous Sign-ins/,
  );
  assert.equal(dom.window.localStorage.getItem("playbook_mvp_v1"), null);
  dom.window.close();
});

test("primary create-event button opens the creation dialog", () => {
  const dom = boot();
  const button = dom.window.document.querySelector(
    ".home-welcome [data-action='create']",
  );
  assert.ok(button);
  button.click();
  assert.ok(dom.window.document.querySelector("#eventForm"));
  assert.equal(
    dom.window.document
      .querySelector("#modalRoot [role='dialog']")
      ?.getAttribute("aria-modal"),
    "true",
  );
  dom.window.close();
});

test("dashboard unifies event management and shows every event rather than a short preview", () => {
  const events = Array.from({ length: 6 }, (_, index) => ({
    id: `all-${index + 1}`,
    title: `来月の予定 ${index + 1}`,
    type: index % 2 ? "練習会" : "大会",
    date: new Date(Date.now() + (index + 3) * 86400000).toISOString(),
    venue: "東京の会場",
    capacity: 12,
    min: 8,
    fee: 0,
    feeUnit: "人",
    players: [],
    waitlist: [],
    expenses: [],
  }));
  const dom = boot({ events });
  const document = dom.window.document;
  assert.equal(document.querySelector("[data-view='events']"), null);
  for (let index = 1; index <= events.length; index++) {
    assert.match(
      document.querySelector("#dashboardEvents").textContent,
      new RegExp(`来月の予定 ${index}`),
    );
  }
  assert.ok(
    document.querySelectorAll("#dashboardEvents .event-card").length >= 6,
  );
  dom.window.close();
});

test("modal owns initial focus, closes on Escape, and restores focus", () => {
  const dom = boot();
  const document = dom.window.document;
  const trigger = document.querySelector(
    ".home-welcome [data-action='create']",
  );
  trigger.focus();
  trigger.click();
  assert.equal(
    document.activeElement,
    document.querySelector("#eventForm [name='title']"),
  );
  document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(document.querySelector("#modalRoot .modal"), null);
  assert.equal(document.activeElement, trigger);
  dom.window.close();
});

test("mobile navigation and scrim stay in sync", () => {
  const dom = boot();
  const document = dom.window.document;
  const menu = document.querySelector("#mobileMenu");
  const sidebar = document.querySelector("#sidebar");
  menu.click();
  assert.equal(sidebar.classList.contains("open"), true);
  assert.equal(menu.getAttribute("aria-expanded"), "true");
  assert.equal(document.querySelector("#sidebarScrim").hidden, false);
  document.querySelector("#sidebarScrim").click();
  assert.equal(sidebar.classList.contains("open"), false);
  assert.equal(menu.getAttribute("aria-expanded"), "false");
  dom.window.close();
});

test("calendar tournament dates show the event name and venue", () => {
  const dom = boot({
    events: [
      {
        id: "calendar-marker",
        title: "冬季フットサル大会",
        type: "大会",
        date: "2026-12-13T10:00:00+09:00",
        venue: "フロンタウン生田",
        capacity: 12,
        min: 8,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector("[data-view='calendar']").click();
  let day = document.querySelector("[data-calendar-day='2026-12-13']");
  for (let month = 0; !day && month < 12; month += 1) {
    document.querySelector("[data-calendar-shift='1']").click();
    day = document.querySelector("[data-calendar-day='2026-12-13']");
  }
  if (!day) {
    for (let month = 0; !day && month < 12; month += 1) {
      document.querySelector("[data-calendar-shift='-1']").click();
      day = document.querySelector("[data-calendar-day='2026-12-13']");
    }
  }
  assert.ok(day.classList.contains("has-events"));
  assert.match(day.textContent, /\d+件/);
  assert.match(day.getAttribute("aria-label"), /予定\d+件/);
  const dayEvents = [...day.querySelectorAll(".calendar-day-event")];
  assert.ok(
    dayEvents.some((event) =>
      /冬季フットサル大会/.test(event.querySelector("strong").textContent),
    ),
  );
  assert.ok(
    dayEvents.some((event) =>
      /フロンタウン生田/.test(event.querySelector("small").textContent),
    ),
  );
  assert.ok(day.querySelector(".calendar-day-event.tournament"));
  dom.window.close();
});

test("creating an event saves it and immediately updates the management view", () => {
  const dom = boot();
  const document = dom.window.document;
  document.querySelector(".home-welcome [data-action='create']").click();
  document.querySelector("#eventForm [name='title']").value = "夜のフットサル";
  document.querySelector("#eventForm [name='venue']").value =
    "世田谷スポーツセンター";
  document.querySelector("#saveEvent").click();

  assert.match(
    document.querySelector("#dashboardEvents").textContent,
    /夜のフットサル/,
  );
  const stored = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  assert.ok(stored.events.some((event) => event.title === "夜のフットサル"));
  assert.equal(document.querySelector("#modalRoot .modal"), null);
  dom.window.close();
});

test("one event creation flow supports practices and structured tournaments", async () => {
  const practiceDom = boot();
  const practiceDocument = practiceDom.window.document;
  practiceDocument.querySelector("[data-view='dashboard']").click();
  practiceDocument.querySelector("[data-action='create']").click();
  assert.equal(
    practiceDocument.querySelector("#eventForm [name='type']").value,
    "練習会",
  );
  assert.equal(
    practiceDocument.querySelector(
      "#eventForm [name='overviewPlayersPerSide']",
    ),
    null,
  );
  practiceDocument.querySelector("#eventForm [name='title']").value =
    "水曜練習会";
  practiceDocument.querySelector("#eventForm [name='venue']").value = "練習場";
  practiceDocument.querySelector("#saveEvent").click();
  const practiceStorage = JSON.parse(
    practiceDom.window.localStorage.getItem("playbook_mvp_v1"),
  );
  assert.equal(
    practiceStorage.events.find((event) => event.title === "水曜練習会").type,
    "練習会",
  );
  practiceDom.window.close();

  const tournamentDom = boot();
  const tournamentDocument = tournamentDom.window.document;
  tournamentDom.window.fetch = async () => ({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({ route: { durationMinutes: 18, distanceKm: 9 } }),
  });
  tournamentDocument.querySelector("[data-view='dashboard']").click();
  tournamentDocument.querySelector("[data-action='create']").click();
  const typeSelect = tournamentDocument.querySelector(
    "#eventForm [name='type']",
  );
  typeSelect.value = "大会";
  typeSelect.dispatchEvent(
    new tournamentDom.window.Event("change", { bubbles: true }),
  );
  tournamentDocument.querySelector("#eventForm [name='title']").value =
    "週末ソサイチ大会";
  tournamentDocument.querySelector("#eventForm [name='venue']").value =
    "大会会場";
  tournamentDocument.querySelector(
    "#eventForm [name='overviewPlayersPerSide']",
  ).value = "8";
  tournamentDocument.querySelector(
    "#eventForm [name='overviewMatchFormat']",
  ).value = "7分ハーフ";
  tournamentDocument.querySelector(
    "#eventForm [name='overviewMatchCount']",
  ).value = "4〜5試合保証";
  tournamentDocument.querySelector("#eventForm [name='overviewPrize']").value =
    "ミニゲーム賞品";
  tournamentDocument.querySelector(
    "#eventForm [name='overviewPrizeDetails']",
  ).value = "キックターゲット景品";
  tournamentDocument.querySelector("#eventForm [name='overviewSpikes']").value =
    "使用可";
  tournamentDocument.querySelector("#eventForm [name='description']").value =
    "集合は開始15分前";
  typeSelect.value = "練習会";
  typeSelect.dispatchEvent(
    new tournamentDom.window.Event("change", { bubbles: true }),
  );
  typeSelect.value = "大会";
  typeSelect.dispatchEvent(
    new tournamentDom.window.Event("change", { bubbles: true }),
  );
  assert.equal(
    tournamentDocument.querySelector(
      "#eventForm [name='overviewPlayersPerSide']",
    ).value,
    "8",
  );
  tournamentDocument.querySelector("#saveEvent").click();
  const saved = JSON.parse(
    tournamentDom.window.localStorage.getItem("playbook_mvp_v1"),
  );
  const tournament = saved.events.find(
    (event) => event.title === "週末ソサイチ大会",
  );
  assert.deepEqual(tournament.overview, {
    playersPerSide: "8",
    matchFormat: "7分ハーフ",
    matchCount: "4〜5試合保証",
    prize: "ミニゲーム賞品",
    prizeDetails: "キックターゲット景品",
    spikes: "使用可",
  });
  const tournamentCard = [
    ...tournamentDocument.querySelectorAll(".event-card"),
  ].find((card) => card.textContent.includes("週末ソサイチ大会"));
  tournamentCard.click();
  assert.match(
    tournamentDocument.querySelector("#modalRoot").textContent,
    /大会概要/,
  );
  const summaryCard = tournamentDocument.querySelector(
    "#modalRoot .event-detail-summary-card",
  );
  assert.ok(summaryCard);
  assert.ok(summaryCard.querySelector(".detail-hero"));
  assert.ok(summaryCard.querySelector(".tournament-overview"));
  const eventNote = tournamentDocument.querySelector("#modalRoot .note-panel");
  assert.ok(eventNote);
  assert.equal(eventNote.open, false);
  eventNote.querySelector("summary").click();
  assert.equal(eventNote.open, true);
  assert.match(eventNote.textContent, /集合は開始15分前/);
  assert.match(
    tournamentDocument.querySelector("#modalRoot").textContent,
    /キックターゲット景品/,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  tournamentDom.window.close();
});

test("editing an event refreshes both its saved card and selected detail", async () => {
  const dom = boot();
  const document = dom.window.document;
  dom.window.fetch = async () => ({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({
      route: {
        distanceKm: 14.2,
        durationMinutes: 24,
        from: "二子玉川駅",
        fetchedAt: new Date().toISOString(),
      },
    }),
  });
  document.querySelector(".home-welcome [data-action='create']").click();
  document.querySelector("#eventForm [name='title']").value =
    "編集前のイベント";
  document.querySelector("#eventForm [name='venue']").value =
    "世田谷スポーツセンター";
  document.querySelector("#saveEvent").click();
  document.querySelector(".event-card[data-open]").click();
  document.querySelector("#modalRoot [data-action='edit']").click();
  document.querySelector("#eventForm [name='title']").value =
    "編集後のイベント";
  document.querySelector("#saveEvent").click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(
    document.querySelector("#dashboardEvents").textContent,
    /編集後のイベント/,
  );
  assert.match(
    document.querySelector("#modalRoot").textContent,
    /編集後のイベント/,
  );
  const stored = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  assert.ok(stored.events.some((event) => event.title === "編集後のイベント"));
  dom.window.close();
});

test("tournament details show an overview section even before details are filled in", () => {
  const dom = boot({
    events: [
      {
        id: "overview-empty",
        title: "概要未入力大会",
        type: "大会",
        date: "2027-02-20T10:00:00+09:00",
        venue: "大会会場",
        capacity: 12,
        min: 8,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document
    .querySelector("#dashboardEvents [data-open='overview-empty']")
    .click();
  const overview = document.querySelector("#modalRoot .tournament-overview");
  assert.ok(overview);
  assert.match(overview.textContent, /大会概要はまだ登録されていません/);
  dom.window.close();
});

test("event creation entry points use one label and tournament browsing has no manual-entry action", () => {
  const dom = boot();
  const document = dom.window.document;
  const dashboardCreate = document.querySelectorAll(
    "#view-dashboard [data-action='create']",
  );
  assert.equal(dashboardCreate.length, 1);
  assert.match(dashboardCreate[0].textContent, /イベントを作成/);
  assert.equal(
    document.querySelectorAll(
      "#view-dashboard [data-action='create-practice'], #view-dashboard [data-action='add-tournament']",
    ).length,
    0,
  );
  document.querySelector("[data-view='calendar']").click();
  assert.match(
    document.querySelector("#view-calendar [data-action='create']").textContent,
    /イベントを作成/,
  );
  document.querySelector("#view-calendar .calendar-day:not(.has-events)").click();
  assert.match(
    document.querySelector("#view-calendar .calendar-empty button").textContent,
    /イベントを作成/,
  );
  document.querySelector("[data-view='tournaments']").click();
  assert.equal(
    document.querySelector("#view-tournaments [data-action='add-tournament']"),
    null,
  );
  assert.doesNotMatch(
    document.querySelector("#view-tournaments").textContent,
    /手入力/,
  );
  dom.window.close();
});

test("event access offers a direct transit route button without automatic route search", async () => {
  const dom = boot({
    events: [
      {
        id: "transit-only",
        title: "電車ルート確認",
        type: "練習会",
        date: "2026-12-30T10:00:00+09:00",
        venue: "会場名",
        address: "東京都世田谷区会場1-2-3",
        capacity: 12,
        min: 8,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  let fetchCount = 0;
  dom.window.fetch = async () => {
    fetchCount++;
    throw new Error("route API should not be called automatically");
  };
  const document = dom.window.document;
  document.querySelector(".event-card[data-open='transit-only']").click();
  const routeBox = document.querySelector("#modalRoot .route-box");
  const transitButton = routeBox.querySelector("a.route-transit-button");
  assert.ok(transitButton);
  assert.match(transitButton.href, /travelmode=transit/);
  assert.match(decodeURIComponent(transitButton.href), /東京都世田谷区会場/);
  assert.equal(routeBox.querySelectorAll("a, button, input, form").length, 1);
  assert.equal(routeBox.querySelector("form"), null);
  assert.equal(fetchCount, 0);
  dom.window.close();
});

test("participant fees automatically become shared settlement entries and update with attendance", async () => {
  const dom = boot({
    events: [
      {
        id: "per-person-fee",
        title: "参加費自動登録テスト",
        type: "大会",
        date: "2026-12-30T10:00:00+09:00",
        venue: "会場",
        capacity: 12,
        min: 1,
        fee: 2500,
        feeUnit: "人",
        organizer: "主催者",
        players: [
          { name: "A", paid: false },
          { name: "B", paid: false },
        ],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  dom.window.fetch = async () => ({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({
      route: {
        durationMinutes: 10,
        distanceKm: 3,
        fetchedAt: new Date().toISOString(),
      },
    }),
  });
  let stored = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  let event = stored.events.find(
    (candidate) => candidate.id === "per-person-fee",
  );
  assert.equal(
    event.expenses.find((expense) => expense.autoType === "participation-fee")
      .amount,
    5000,
  );

  document.querySelector(".event-card[data-open='per-person-fee']").click();
  document.querySelector("#modalRoot [data-action='join']").click();
  document.querySelector("#memberNames").value = "メンバーC";
  document.querySelector("#addMember").click();
  stored = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  event = stored.events.find((candidate) => candidate.id === "per-person-fee");
  assert.equal(event.players.length, 3);
  assert.equal(
    event.expenses.find((expense) => expense.autoType === "participation-fee")
      .amount,
    7500,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  dom.window.close();
});

test("rejects an event whose minimum attendance exceeds capacity", () => {
  const dom = boot();
  const document = dom.window.document;
  document.querySelector(".home-welcome [data-action='create']").click();
  const form = document.querySelector("#eventForm");
  form.elements.title.value = "参加人数が成立しないイベント";
  form.elements.venue.value = "世田谷スポーツセンター";
  form.elements.min.value = "13";
  form.elements.capacity.value = "12";
  form.elements.capacity.dispatchEvent(
    new dom.window.Event("input", { bubbles: true }),
  );
  document.querySelector("#saveEvent").click();
  assert.ok(document.querySelector("#modalRoot .modal"));
  assert.equal(form.elements.min.validity.valid, false);
  dom.window.close();
});

test("keeps the creation form open and does not claim success when storage fails", () => {
  const dom = boot();
  const document = dom.window.document;
  Object.defineProperty(dom.window.Storage.prototype, "setItem", {
    configurable: true,
    value() {
      throw new dom.window.DOMException("Quota exceeded", "QuotaExceededError");
    },
  });
  document.querySelector(".home-welcome [data-action='create']").click();
  document.querySelector("#eventForm [name='title']").value = "未保存イベント";
  document.querySelector("#eventForm [name='venue']").value = "会場";
  document.querySelector("#saveEvent").click();

  assert.ok(document.querySelector("#eventForm"));
  assert.match(
    document.querySelector("#toast").textContent,
    /保存できませんでした/,
  );
  assert.doesNotMatch(
    document.querySelector("#toast").textContent,
    /イベントを作成しました/,
  );
  dom.window.close();
});

test("keeps the settlement page focused on totals and relevant next steps", () => {
  const dom = boot();
  const document = dom.window.document;
  document.querySelector("[data-view='settlement']").click();
  const page = document.querySelector("#view-settlement");
  assert.ok(page.querySelector(".finance-summary"));
  assert.ok(page.querySelector(".finance-list"));
  assert.equal(page.querySelector(".compact-list"), null);
  assert.equal(page.querySelector(".split-note"), null);
  assert.match(page.textContent, /立替経費/);
  assert.match(page.textContent, /未精算の目安/);
  dom.window.close();
});

test("does not render duplicate dates or fake clickable team/profile controls", () => {
  const dom = boot();
  const document = dom.window.document;
  assert.equal(document.querySelectorAll("#todayLabel").length, 1);
  assert.equal(document.querySelectorAll(".home-date").length, 0);
  assert.equal(document.querySelector(".team-card"), null);
  assert.equal(document.querySelector(".sidebar-footer"), null);
  assert.equal(document.querySelector(".avatar").tagName, "BUTTON");
  dom.window.close();
});

test("repairs legacy event records before rendering", () => {
  const dom = boot({
    currentUser: "メンバーA",
    events: [
      { id: "legacy-one", title: "古いイベント", date: "2026-12-30T10:00:00Z" },
      {
        id: "legacy-cup",
        title: "旧大会メモ",
        type: "大会",
        date: "2026-12-30T10:00:00Z",
        description:
          "8人制。7分ハーフまたは12分1本。4〜5試合保証。スパイク使用可。",
      },
      null,
      { id: "e1", title: "旧デモ", date: "2026-12-30T10:00:00Z" },
    ],
  });
  const stored = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const legacy = stored.events.find((event) => event.id === "legacy-one");
  assert.ok(legacy);
  assert.deepEqual(legacy.players, []);
  assert.deepEqual(legacy.waitlist, []);
  assert.deepEqual(legacy.expenses, []);
  const migratedTournament = stored.events.find(
    (event) => event.id === "legacy-cup",
  );
  assert.equal(migratedTournament.overview.playersPerSide, "8");
  assert.equal(
    migratedTournament.overview.matchFormat,
    "7分ハーフまたは12分1本",
  );
  assert.equal(migratedTournament.overview.matchCount, "4〜5試合保証");
  assert.equal(migratedTournament.overview.spikes, "使用可");
  assert.ok(!stored.events.some((event) => event.id === "e1"));
  assert.match(
    dom.window.document.querySelector("#view-dashboard").textContent,
    /Mickey Football Club/i,
  );
  dom.window.close();
});

test("refuses to turn unsafe event sources into clickable links", () => {
  const dom = boot({
    events: [
      {
        id: "unsafe-source",
        title: "Unsafe URL test",
        type: "練習会",
        date: "2026-12-30T10:00:00+09:00",
        venue: "世田谷スポーツセンター",
        source: "javascript:alert(1)",
        capacity: 12,
        min: 8,
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector("[data-view='dashboard']").click();
  document.querySelector(".event-card[data-open='unsafe-source']").click();
  assert.equal(
    document.querySelector("#modalRoot a[href^='javascript:']"),
    null,
  );
  assert.equal(document.querySelector("#modalRoot .source-event-link"), null);
  dom.window.close();
});

test("map page includes every registered tournament regardless of attendance or date", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "past-cup",
        title: "参加済みカップ",
        type: "大会",
        date: "2025-11-01T09:00:00+09:00",
        venue: "新宿サッカー場",
        address: "東京都新宿区",
        capacity: 12,
        min: 1,
        fee: 1000,
        feeUnit: "人",
        players: [{ name: "メンバー", paid: false }],
        waitlist: [],
        expenses: [],
        latitude: 35.6895,
        longitude: 139.6917,
      },
      {
        id: "past-no-registration",
        title: "未参加の過去大会",
        type: "大会",
        date: "2025-10-01T09:00:00+09:00",
        venue: "別会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
      {
        id: "future-cup",
        title: "今後の大会",
        type: "大会",
        date: "2027-10-01T09:00:00+09:00",
        venue: "未来会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "メンバー", paid: false }],
        waitlist: [],
        expenses: [],
        latitude: null,
        longitude: null,
      },
    ],
  });
  dom.window.document.querySelector('[data-view="map"]').click();
  const mapPage = dom.window.document.querySelector("#view-map");
  assert.match(mapPage.textContent, /参加済みカップ/);
  assert.match(mapPage.textContent, /未参加の過去大会/);
  assert.match(mapPage.textContent, /今後の大会/);
  assert.match(mapPage.textContent, /地図に表示中/);
  assert.match(mapPage.querySelector(".venue-map-summary").textContent, /1\s*\/\s*5/);
  assert.equal(mapPage.querySelectorAll(".venue-map-row").length, 5);
  dom.window.close();
});

test("escapes shared event IDs before rendering them into HTML attributes", () => {
  const maliciousId = '"><img src=x onerror="alert(1)">';
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: maliciousId,
        title: "安全な大会名",
        type: "大会",
        date: "2027-02-01T09:00:00+09:00",
        venue: "会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const card = [...dom.window.document.querySelectorAll(".event-card")].find(
    (item) => item.textContent.includes("安全な大会名"),
  );
  assert.ok(card);
  assert.equal(card.getAttribute("data-open"), maliciousId);
  assert.equal(card.querySelector("img"), null);
  dom.window.close();
});

test("automatically geocodes tournament venues when the map is first opened", async () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "stale-geocode",
        title: "検索失敗済み大会",
        type: "大会",
        date: "2027-02-01T09:00:00+09:00",
        venue: "スタジアム",
        address: "東京都調布市",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
        locationError: "Route provider returned 400",
      },
    ],
  });
  const requests = [];
  dom.window.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return {
      ok: true,
      json: async () => ({
        results: requests.at(-1).body.venues.map((venue, index) => ({
          id: venue.id,
          latitude: 35.6 + index * 0.01,
          longitude: 139.5 + index * 0.01,
          label: venue.venue,
          provider: "OpenStreetMap",
        })),
      }),
    };
  };
  dom.window.document.querySelector('[data-view="map"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/venue-geocode");
  assert.ok(requests[0].body.venues.some((venue) => venue.address));
  assert.ok(requests[0].body.venues.some((venue) => venue.id === "stale-geocode"));
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const tournaments = saved.events.filter((event) => event.type === "大会");
  assert.ok(tournaments.length > 0);
  assert.ok(tournaments.every((event) => Number.isFinite(event.latitude)));
  assert.equal(
    tournaments.find((event) => event.id === "stale-geocode").locationError,
    undefined,
  );
  dom.window.close();
});

test("map pin popup shows only the venue name", async () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "venue-pin",
        title: "大会タイトルは表示しない",
        type: "大会",
        date: "2026-01-01T09:00:00+09:00",
        venue: "あおばスカイフィールド",
        address: "神奈川県横浜市港北区北新横浜1-12",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
        latitude: 35.51,
        longitude: 139.61,
      },
    ],
  });
  const popups = [];
  const map = {
    setView() { return this; },
    invalidateSize() {},
    fitBounds() {},
  };
  dom.window.L = {
    map: () => map,
    tileLayer: () => ({ addTo() { return this; } }),
    featureGroup: () => ({
      addTo() { return this; },
      clearLayers() {},
      getBounds: () => ({ pad: () => ({}) }),
    }),
    marker: () => ({
      bindPopup(content) { popups.push(content); return this; },
      addTo() { return this; },
    }),
  };
  dom.window.document.querySelector('[data-view="map"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(popups.includes("<strong>あおばスカイフィールド</strong>"));
  assert.ok(popups.every((popup) => !popup.includes("大会タイトルは表示しない")));
  dom.window.close();
});

test("past tournament details allow adding participants to the historical roster", () => {
  const pastTournament = {
    id: "past-tournament-registration",
    title: "過去大会の参加登録テスト",
    type: "大会",
    date: "2020-06-20T09:00:00+09:00",
    venue: "過去の会場",
    capacity: 1,
    min: 1,
    fee: 0,
    feeUnit: "人",
    players: [{ name: "すでに参加した人", paid: false }],
    waitlist: [],
    expenses: [],
  };
  const dom = boot({ currentUser: "Koki", events: [pastTournament] });
  const document = dom.window.document;
  document.querySelector("[data-view='history']").click();
  document.querySelector("#view-history [data-open='past-tournament-registration']").click();
  const joinButton = document.querySelector("#modalRoot [data-action='join']");
  assert.ok(joinButton);
  assert.equal(joinButton.disabled, false);
  assert.match(document.querySelector("#modalRoot").textContent, /チーム内の参加記録を追加できます/);
  joinButton.click();
  assert.match(document.querySelector("#modalRoot").textContent, /開催終了大会の参加メンバーを編集/);
  document.querySelector("#memberNames").value = "Koki";
  document.querySelector("#addMember").click();
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const savedTournament = saved.events.find((event) => event.id === pastTournament.id);
  assert.deepEqual(savedTournament.players.map((person) => person.name), [
    "すでに参加した人",
    "Koki",
  ]);
  assert.deepEqual(savedTournament.waitlist, []);
  dom.window.close();
});

test("signed-in members can self-register for a past tournament regardless of roster capacity", async () => {
  const saves = [];
  let revision = 3;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem("mfc_auth_session_v1", JSON.stringify({
    access_token: "member-jwt",
    refresh_token: "refresh-token",
    user: {
      id: "member-past",
      email: "member@example.com",
      user_metadata: { full_name: "Past Player" },
    },
  }));
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith("/rpc/get_or_create_club"))
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          id: "club-past",
          name: "MICKEY FOOTBALL CLUB",
          revision,
          payload: { currentUser: "", events: [{
            id: "shared-past-tournament",
            title: "共有済みの過去大会",
            type: "大会",
            date: "2020-06-20T09:00:00+09:00",
            venue: "過去の会場",
            capacity: 1,
            min: 1,
            fee: 0,
            feeUnit: "人",
            players: [{ name: "過去参加者", paid: false }],
            waitlist: [],
            expenses: [],
          }] },
        }),
      };
    if (path.endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 30));
  const document = dom.window.document;
  document.querySelector("[data-view='history']").click();
  document.querySelector("#view-history [data-open='shared-past-tournament']").click();
  const joinButton = document.querySelector("#modalRoot [data-action='join']");
  assert.ok(joinButton);
  assert.equal(joinButton.disabled, false);
  joinButton.click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 30));
  const savedTournament = saves.at(-1).events.find((event) => event.id === "shared-past-tournament");
  assert.ok(savedTournament.players.some((person) => person.userId === "member-past"));
  assert.deepEqual(savedTournament.waitlist, []);
  dom.window.close();
});

test("archives expired tournaments instead of showing them in the dashboard", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "past-tournament",
        title: "昨年のカップ戦",
        type: "大会",
        date: "2025-08-10T09:00:00+09:00",
        venue: "過去の会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "参加者", paid: true }],
        waitlist: [],
        expenses: [],
        description: "結果と要項を保存した過去大会メモ",
      },
      {
        id: "future-tournament",
        title: "来月の大会",
        type: "大会",
        date: "2027-01-10T09:00:00+09:00",
        venue: "次の会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
      {
        id: "past-practice",
        title: "過去の練習会",
        type: "練習会",
        date: "2025-07-10T09:00:00+09:00",
        venue: "練習場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const dashboard = dom.window.document.querySelector("#view-dashboard");
  assert.doesNotMatch(
    dashboard.querySelector("#dashboardEvents").textContent,
    /昨年のカップ戦/,
  );
  assert.match(
    dashboard.querySelector("#dashboardEvents").textContent,
    /来月の大会/,
  );
  dom.window.document.querySelector('[data-view="history"]').click();
  const history = dom.window.document.querySelector("#view-history");
  assert.match(history.textContent, /昨年のカップ戦/);
  assert.doesNotMatch(history.textContent, /来月の大会|過去の練習会/);
  history.querySelector('[data-open="past-tournament"]').click();
  assert.match(dom.window.document.querySelector("#modalRoot").textContent, /過去大会メモ/);
  const saved = JSON.parse(
    dom.window.localStorage.getItem("playbook_mvp_v1"),
  );
  assert.ok(saved.events.some((event) => event.id === "past-tournament"));
  dom.window.close();
});

test("match result records goal scorers and optional assists and keeps them on edit", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "scorer-match",
        title: "得点者記録テスト",
        type: "大会",
        date: "2025-12-01T09:00:00+09:00",
        venue: "スタジアム",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [
          { name: "田中", paid: false },
          { name: "佐藤", paid: false },
        ],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="history"]').click();
  document.querySelector('[data-open="scorer-match"]').click();
  document.querySelector('[data-action="result"][data-id="scorer-match"]').click();
  document.querySelector("#homeScore").value = "2";
  document.querySelector("#awayScore").value = "1";
  document.querySelector("#opponent").value = "ブルーチーム";
  document.querySelector('[data-add-goal="0"]').click();
  assert.equal(document.querySelector('[data-goal-scorer="0"]')?.tagName, "SELECT");
  assert.deepEqual(
    [...document.querySelector('[data-goal-scorer="0"]').options]
      .map((option) => option.value)
      .filter(Boolean),
    ["田中", "佐藤"],
  );
  assert.equal(document.querySelector('[data-goal-assist="0"]')?.tagName, "SELECT");
  document.querySelector('[data-goal-scorer="0"]').value = "田中";
  document.querySelector('[data-goal-assist="0"]').value = "佐藤";
  document.querySelector('[data-add-goal="0"]').click();
  document.querySelector('[data-goal-scorer="1"]').value = "佐藤";
  document.querySelector("#addMatchResult").click();
  document.querySelector('[data-match-opponent="1"]').value = "レッドチーム";
  document.querySelector('[data-match-home="1"]').value = "1";
  document.querySelector('[data-match-away="1"]').value = "0";
  document.querySelector('[data-add-goal="1"]').click();
  document.querySelector('[data-match-card="1"] [data-goal-scorer="0"]').value = "田中";
  document.querySelector("#saveResult").click();
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const match = saved.events.find((event) => event.id === "scorer-match");
  assert.deepEqual(match.result.goals, [
    { scorer: "田中", assist: "佐藤" },
    { scorer: "佐藤", assist: "" },
  ]);
  assert.equal(match.results.length, 2);
  assert.equal(match.results[1].opponent, "レッドチーム");
  assert.deepEqual(match.results[1].goals, [{ scorer: "田中", assist: "" }]);
  assert.equal(document.querySelectorAll("#modalRoot .result-match-card").length, 2);
  const resultSection = document.querySelector("#modalRoot");
  assert.match(resultSection.textContent, /得点者/);
  assert.match(resultSection.textContent, /アシスト：佐藤/);
  resultSection.querySelector('[data-action="result"]').click();
  assert.equal(document.querySelectorAll("#matchResults .result-match-card").length, 2);
  assert.equal(
    document.querySelectorAll('[data-match-card="0"] .goal-entry-row').length,
    2,
  );
  assert.equal(document.querySelector('[data-match-card="0"] [data-goal-assist="0"]').value, "佐藤");
  dom.window.close();
});

test("records multiple goalkeepers with saves and defenders per match and preserves them for rankings", () => {
  const names = ["GK A", "GK B", "GK C", "DEF A", "DEF B", "DEF C"];
  const dom = boot({
    currentUser: "メンバー",
    events: [{
      id: "defense-record",
      title: "守備記録テスト",
      type: "大会",
      date: "2025-12-01T09:00:00+09:00",
      venue: "スタジアム",
      capacity: 12,
      min: 1,
      fee: 0,
      feeUnit: "人",
      players: names.map((name) => ({ name, paid: false })),
      waitlist: [],
      expenses: [],
    }],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="history"]').click();
  document.querySelector('[data-open="defense-record"]').click();
  document.querySelector('[data-action="result"][data-id="defense-record"]').click();
  document.querySelector("#homeScore").value = "1";
  document.querySelector("#awayScore").value = "0";
  for (const [index, [name, saves]] of [["GK A", 4], ["GK B", 2], ["GK C", 1]].entries()) {
    document.querySelector('[data-add-goalkeeper="0"]').click();
    const row = index;
    document.querySelector(`[data-match-card="0"] [data-goalkeeper-name="${row}"]`).value = name;
    document.querySelector(`[data-match-card="0"] [data-goalkeeper-saves="${row}"]`).value = String(saves);
  }
  for (const [index, name] of ["DEF A", "DEF B", "DEF C"].entries()) {
    document.querySelector('[data-add-defender="0"]').click();
    document.querySelector(`[data-match-card="0"] [data-defender-name="${index}"]`).value = name;
  }
  document.querySelector("#saveResult").click();
  let saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  let match = saved.events.find((event) => event.id === "defense-record").results[0];
  assert.deepEqual(match.goalkeepers, [
    { name: "GK A", saves: 4 },
    { name: "GK B", saves: 2 },
    { name: "GK C", saves: 1 },
  ]);
  assert.deepEqual(match.defenders, ["DEF A", "DEF B", "DEF C"]);
  assert.match(document.querySelector("#modalRoot").textContent, /クリーンシート/);
  assert.match(document.querySelector("#modalRoot").textContent, /GK A（4セーブ）/);

  document.querySelector('[data-action="result"][data-id="defense-record"]').click();
  assert.equal(document.querySelectorAll("[data-goalkeeper-name]").length, 3);
  assert.equal(document.querySelectorAll("[data-defender-name]").length, 3);
  assert.equal(document.querySelector('[data-goalkeeper-saves="1"]').value, "2");
  document.querySelector("#modalRoot [data-close]").click();
  document.querySelector('[data-view="records"]').click();
  const records = document.querySelector("#view-records");
  assert.match(records.textContent, /セーブ数ランキング/);
  assert.match(records.textContent, /クリーンシートランキング/);
  for (const name of names) assert.match(records.textContent, new RegExp(name));
  assert.match(records.textContent, /4セーブ/);
  assert.match(records.textContent, /1試合/);
  dom.window.close();
});

test("clean sheet rankings only count recorded players in matches where the opponent scores zero", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [{
      id: "clean-sheet-stats",
      title: "クリーンシート集計",
      type: "大会",
      date: "2025-12-01T09:00:00+09:00",
      venue: "スタジアム",
      capacity: 12,
      min: 1,
      fee: 0,
      feeUnit: "人",
      players: [],
      waitlist: [],
      expenses: [],
      results: [
        { home: 0, away: 0, goalkeepers: [{ name: "Keeper", saves: 3 }], defenders: ["Defender A", "Defender B"] },
        { home: 2, away: 1, goalkeepers: [{ name: "Keeper", saves: 5 }], defenders: ["Defender A"] },
        { home: 1, away: 0, goalkeepers: [{ name: "Keeper", saves: 4 }], defenders: ["Defender B"] },
      ],
    }],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="records"]').click();
  const cards = [...document.querySelectorAll("#view-records .leaderboard-card")];
  const saves = cards.find((card) => card.textContent.includes("セーブ数ランキング"));
  const cleanSheets = cards.find((card) => card.textContent.includes("クリーンシートランキング"));
  assert.match(saves.textContent, /Keeper/);
  assert.match(saves.textContent, /12セーブ/);
  const rankings = Object.fromEntries(
    [...cleanSheets.querySelectorAll(".record-ranking li")].map((row) => [
      row.querySelector("strong").textContent,
      row.querySelector("b").textContent,
    ]),
  );
  assert.equal(rankings.Keeper, "2試合");
  assert.equal(rankings["Defender A"], "1試合");
  assert.equal(rankings["Defender B"], "2試合");
  dom.window.close();
});

test("does not save a scorer entry without a scorer or with more recorded goals than the score", () => {
  const dom = boot();
  const document = dom.window.document;
  document.querySelector(".home-welcome [data-action='create']").click();
  document.querySelector("#eventForm [name='title']").value = "得点入力確認";
  document.querySelector("#eventForm [name='venue']").value = "会場";
  document.querySelector("#saveEvent").click();
  const eventCard = [...document.querySelectorAll(".event-card")].find((card) =>
    card.textContent.includes("得点入力確認"),
  );
  eventCard.click();
  document.querySelector('[data-action="result"]').click();
  document.querySelector("#homeScore").value = "0";
  document.querySelector('[data-add-goal="0"]').click();
  document.querySelector("#saveResult").click();
  assert.ok(document.querySelector("#modalRoot .modal"));
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1")).events.find(
      (event) => event.title === "得点入力確認",
    ).result,
    null,
  );
  dom.window.close();
});

test("allows manual scorer and assist names when a past tournament has no participants", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "past-empty-roster",
        title: "参加者未登録の過去大会",
        type: "大会",
        date: "2025-04-01T09:00:00+09:00",
        venue: "会場",
        capacity: 12,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="history"]').click();
  document.querySelector('[data-open="past-empty-roster"]').click();
  document.querySelector('[data-action="result"]').click();
  document.querySelector("#homeScore").value = "1";
  document.querySelector('[data-add-goal="0"]').click();
  assert.equal(document.querySelector('[data-goal-scorer="0"]')?.tagName, "INPUT");
  assert.equal(document.querySelector('[data-goal-assist="0"]')?.tagName, "INPUT");
  document.querySelector('[data-goal-scorer="0"]').value = "過去大会の得点者";
  document.querySelector('[data-goal-assist="0"]').value = "過去大会のアシスト";
  document.querySelector("#saveResult").click();
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const pastEvent = saved.events.find((event) => event.id === "past-empty-roster");
  assert.deepEqual(pastEvent.result.goals, [
    { scorer: "過去大会の得点者", assist: "過去大会のアシスト" },
  ]);
  dom.window.close();
});

test("allows editing participant records after a tournament has ended", () => {
  const dom = boot({
    currentUser: "管理者",
    events: [
      {
        id: "past-roster-edit",
        title: "開催終了大会",
        type: "大会",
        date: "2025-03-01T09:00:00+09:00",
        venue: "過去の会場",
        capacity: 1,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "既存参加者", paid: false }],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="history"]').click();
  document.querySelector('[data-open="past-roster-edit"]').click();
  const editButton = document.querySelector('[data-action="edit-roster"]');
  assert.ok(editButton);
  editButton.click();
  document.querySelector("#memberNames").value = "あとから追加した参加者";
  document.querySelector("#addMember").click();
  let saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  let event = saved.events.find((item) => item.id === "past-roster-edit");
  assert.deepEqual(
    event.players.map((person) => person.name),
    ["既存参加者", "あとから追加した参加者"],
  );
  assert.equal(event.waitlist.length, 0);
  document.querySelector('[data-open="past-roster-edit"]').click();
  document
    .querySelector('[data-action="remove-player"][data-index="1"]')
    .click();
  saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  event = saved.events.find((item) => item.id === "past-roster-edit");
  assert.deepEqual(event.players.map((person) => person.name), ["既存参加者"]);
  dom.window.close();
});

test("team records aggregate goal and attendance rankings, tournament recaps, and MVP votes", () => {
  const dom = boot({
    currentUser: "メンバー",
    events: [
      {
        id: "recap-cup-one",
        title: "春のカップ",
        type: "大会",
        date: "2025-05-10T09:00:00+09:00",
        venue: "第一会場",
        capacity: 10,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "Alice", paid: false }, { name: "Bob", paid: false }],
        waitlist: [],
        expenses: [],
        results: [
          { opponent: "赤チーム", home: 2, away: 1, goals: [
            { scorer: "Alice", assist: "Bob" },
            { scorer: "Alice", assist: "" },
          ] },
          { opponent: "青チーム", home: 1, away: 0, goals: [
            { scorer: "Bob", assist: "Alice" },
          ] },
        ],
      },
      {
        id: "recap-cup-two",
        title: "秋のカップ",
        type: "大会",
        date: "2025-10-10T09:00:00+09:00",
        venue: "第二会場",
        capacity: 10,
        min: 1,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "Bob", paid: false }],
        waitlist: [],
        expenses: [],
        result: { opponent: "緑チーム", home: 0, away: 1, goals: [] },
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector('[data-view="records"]').click();
  const records = document.querySelector("#view-records");
  assert.match(records.textContent, /Alice/);
  assert.match(records.textContent, /Bob/);
  assert.match(records.textContent, /参加回数・参加率/);
  assert.match(records.textContent, /連続2回/);
  assert.match(records.textContent, /春のカップ/);
  assert.match(records.textContent, /第2試合/);
  assert.equal(records.querySelectorAll(".recap-card").length, 2);
  records.querySelector('[data-action="mvp-vote"][data-id="recap-cup-one"]').click();
  document.querySelector("#mvpVoter").value = "Bob";
  document.querySelector("#mvpCandidate").value = "Alice";
  document.querySelector("#saveMvpVote").click();
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const event = saved.events.find((item) => item.id === "recap-cup-one");
  assert.deepEqual(event.mvpVotes, [{ voter: "Bob", candidate: "Alice" }]);
  assert.match(document.querySelector("#view-records").textContent, /1票/);
  dom.window.close();
});

test("members can request a password reset email from the login form", async () => {
  const calls = [];
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/signup"))
      return { ok: false, status: 400, text: async () => JSON.stringify({ message: "Anonymous signups disabled" }) };
    if (String(url).endsWith("/auth/v1/recover"))
      return { ok: true, status: 200, text: async () => "" };
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  document.querySelector("#loginEmail").value = "member@example.com";
  document.querySelector("#forgotPasswordButton").click();
  assert.equal(document.querySelector("#resetEmail").value, "member@example.com");
  document.querySelector("#sharedRecoveryRequestForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const recoveryCall = calls.find((call) => call.url.endsWith("/auth/v1/recover"));
  assert.ok(recoveryCall);
  assert.deepEqual(JSON.parse(recoveryCall.options.body), {
    email: "member@example.com",
    redirect_to: "https://mfc.test/",
  });
  assert.match(document.querySelector("#sharedGateMessage").textContent, /再設定リンクをメールで送信しました/);
  dom.window.close();
});

test("a recovery link lets a member set and confirm a new password", async () => {
  const calls = [];
  const dom = new JSDOM(html, {
    url: "https://mfc.test/#access_token=recovery-token&type=recovery",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: "member-1" }) };
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedGate").hidden, false);
  assert.equal(document.querySelector("#sharedRecoveryCompleteForm").hidden, false);
  document.querySelector("#recoveryPassword").value = "new-password-123";
  document.querySelector("#recoveryPasswordConfirm").value = "new-password-123";
  await document.querySelector("#sharedRecoveryCompleteForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://mickey.supabase.co/auth/v1/user");
  assert.equal(calls[0].options.headers.Authorization, "Bearer recovery-token");
  assert.deepEqual(JSON.parse(calls[0].options.body), { password: "new-password-123" });
  assert.match(document.querySelector("#sharedGateMessage").textContent, /パスワードを変更しました/);
  assert.equal(document.querySelector("#sharedLoginForm").hidden, false);
  assert.equal(dom.window.location.hash, "");
  dom.window.close();
});

test("login errors explain incorrect credentials, unconfirmed email, and rate limits", async () => {
  let nextAuthError = {
    code: "invalid_credentials",
    message: "Invalid login credentials",
    status: 400,
  };
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url) => {
    if (String(url).endsWith("/auth/v1/signup"))
      return { ok: false, status: 400, text: async () => JSON.stringify({ message: "Anonymous signups disabled" }) };
    if (String(url).includes("/auth/v1/token?grant_type=password"))
      return { ok: false, status: nextAuthError.status, text: async () => JSON.stringify(nextAuthError) };
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  document.querySelector("#loginEmail").value = "member@example.com";
  document.querySelector("#loginPassword").value = "wrong-password";
  await document.querySelector("#sharedLoginForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  assert.match(document.querySelector("#sharedGateMessage").textContent, /メールアドレスまたはパスワードが正しくありません/);
  assert.match(document.querySelector("#sharedGateMessage").textContent, /パスワードを忘れた方/);
  assert.match(document.querySelector("#sharedGateMessage").textContent, /invalid_credentials/);

  nextAuthError = { code: "email_not_confirmed", message: "Email not confirmed", status: 400 };
  await document.querySelector("#sharedLoginForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  assert.match(document.querySelector("#sharedGateMessage").textContent, /確認メール/);
  assert.match(document.querySelector("#sharedGateMessage").textContent, /email_not_confirmed/);

  nextAuthError = { code: "over_request_rate_limit", message: "Too many requests", status: 429 };
  await document.querySelector("#sharedLoginForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  assert.match(document.querySelector("#sharedGateMessage").textContent, /少し待ってから/);
  dom.window.close();
});

test("search inputs preserve DOM identity while filtering so Japanese IME composition is not interrupted", () => {
  const futureDate = new Date(Date.now() + 10 * 86400000).toISOString();
  const dom = boot({
    events: [
      {
        id: "ime-1",
        title: "川崎フットサル練習",
        type: "練習会",
        date: futureDate,
        venue: "フロンタウン生田",
        capacity: 12,
        min: 4,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
      {
        id: "ime-2",
        title: "横浜ソサイチ大会",
        type: "大会",
        date: futureDate,
        venue: "あおば",
        capacity: 12,
        min: 8,
        fee: 0,
        feeUnit: "人",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  const searchInput = document.querySelector("#eventSearch");
  searchInput.value = "川崎";
  searchInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.strictEqual(document.querySelector("#eventSearch"), searchInput);
  assert.match(document.querySelector("#dashboardEventsList").textContent, /川崎フットサル練習/);
  assert.doesNotMatch(document.querySelector("#dashboardEventsList").textContent, /横浜ソサイチ大会/);
  dom.window.close();
});

test("adding and deleting expenses refreshes dashboard, settlement, and detail without blank payers", () => {
  const futureDate = new Date(Date.now() + 10 * 86400000).toISOString();
  const dom = boot({
    currentUser: "",
    events: [
      {
        id: "exp-1",
        title: "経費テスト練習",
        type: "練習会",
        date: futureDate,
        venue: "会場",
        capacity: 10,
        min: 2,
        fee: 0,
        feeUnit: "人",
        players: [{ name: "佐藤", paid: false }],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector("#dashboardEvents [data-open='exp-1']").click();
  document.querySelector("#modalRoot [data-action='expense']").click();
  const payerOptions = [...document.querySelectorAll("#expensePayer option")].map((o) => o.value);
  assert.ok(payerOptions.every((value) => value.trim().length > 0));
  document.querySelector("#expenseLabel").value = "コート代";
  document.querySelector("#expenseAmount").value = "12000";
  document.querySelector("#saveExpense").click();
  assert.match(document.querySelector("#modalRoot").textContent, /コート代/);
  assert.match(document.querySelector("#view-dashboard").textContent, /85,000/);

  document.querySelector("#modalRoot [data-action='remove-expense']").click();
  assert.doesNotMatch(document.querySelector("#modalRoot").textContent, /コート代/);
  assert.match(document.querySelector("#view-dashboard").textContent, /73,000/);
  dom.window.close();
});

test("remove-player updates background views and does not auto-promote when still at capacity", () => {
  const futureDate = new Date(Date.now() + 10 * 86400000).toISOString();
  const dom = boot({
    events: [
      {
        id: "cap-1",
        title: "定員確認練習",
        type: "練習会",
        date: futureDate,
        venue: "会場",
        capacity: 2,
        min: 1,
        fee: 1000,
        feeUnit: "人",
        players: [
          { name: "A", paid: false },
          { name: "B", paid: false },
          { name: "C", paid: false },
        ],
        waitlist: [{ name: "D", paid: false }],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector("#dashboardEvents [data-open='cap-1']").click();
  document.querySelector("#modalRoot [data-action='remove-player'][data-index='2']").click();
  const saved = JSON.parse(dom.window.localStorage.getItem("playbook_mvp_v1"));
  const event = saved.events.find((item) => item.id === "cap-1");
  assert.deepEqual(event.players.map((p) => p.name), ["A", "B"]);
  assert.deepEqual(event.waitlist.map((p) => p.name), ["D"]);
  assert.match(document.querySelector("#dashboardEvents [data-open='cap-1']").textContent, /2 \/ 2人/);
  dom.window.close();
});

test("editing an event preserves the save label on type change and clears stale sourceSnapshot on URL change", () => {
  const futureDate = new Date(Date.now() + 10 * 86400000).toISOString();
  const dom = boot({
    events: [
      {
        id: "edit-1",
        title: "編集対象大会",
        type: "大会",
        date: futureDate,
        venue: "会場A",
        capacity: 12,
        min: 8,
        fee: 30000,
        feeUnit: "チーム",
        source: "https://www.f-channel.net/event/99999/",
        sourceSnapshot: {
          venue: "古いスナップショット会場",
          description: "古い大会要項",
        },
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  const document = dom.window.document;
  document.querySelector("#dashboardEvents [data-open='edit-1']").click();
  document.querySelector("#modalRoot [data-action='edit']").click();
  const typeSelect = document.querySelector("#eventForm [name='type']");
  typeSelect.value = "練習会";
  typeSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(document.querySelector("#saveEvent").textContent, "変更を保存");
  typeSelect.value = "大会";
  typeSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  document.querySelector("#eventForm [name='source']").value = "";
  document.querySelector("#saveEvent").click();
  assert.doesNotMatch(document.querySelector("#modalRoot").textContent, /古いスナップショット会場/);
  dom.window.close();
});

test("STATE_CONFLICT reloads shared state even while the event detail modal is open", async () => {
  let getCalls = 0;
  const futureDate = new Date(Date.now() + 10 * 86400000).toISOString();
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-1",
        email: "member@example.com",
        user_metadata: { full_name: "メンバーA" },
      },
    }),
  );
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/rpc/get_or_create_club")) {
      getCalls += 1;
      const players =
        getCalls === 1
          ? [{ name: "メンバーA", userId: "member-1", paid: false }]
          : [
              { name: "メンバーA", userId: "member-1", paid: false },
              { name: "メンバーB", userId: "member-2", paid: false },
            ];
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            revision: getCalls === 1 ? 1 : 2,
            payload: {
              events: [
                {
                  id: "conflict-event",
                  title: "競合テスト",
                  type: "練習会",
                  date: futureDate,
                  venue: "会場",
                  capacity: 10,
                  min: 2,
                  fee: 0,
                  feeUnit: "人",
                  players,
                  waitlist: [],
                  expenses: [],
                },
              ],
            },
          }),
      };
    }
    if (target.endsWith("/rpc/save_team_state")) {
      return {
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({ code: "40001", message: "STATE_CONFLICT" }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  document.querySelector("#dashboardEvents [data-open='conflict-event']").click();
  const checkbox = document.querySelector("#modalRoot .payment-check input");
  checkbox.checked = true;
  checkbox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await new Promise((resolve) => dom.window.setTimeout(resolve, 260));
  assert.equal(getCalls, 2);
  assert.match(document.querySelector("#modalRoot").textContent, /メンバーB/);
  dom.window.close();
});

test("shared mode locks MVP voting to the signed-in member and display-name change updates records", async () => {
  const saves = [];
  let revision = 5;
  const dom = new JSDOM(html, {
    url: "https://mfc.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.localStorage.setItem(
    "mfc_auth_session_v1",
    JSON.stringify({
      access_token: "member-jwt",
      refresh_token: "refresh-token",
      user: {
        id: "member-self",
        email: "self@example.com",
        user_metadata: { full_name: "旧太郎" },
      },
    }),
  );
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/rpc/get_or_create_club")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "club-1",
            name: "MICKEY FOOTBALL CLUB",
            revision,
            payload: {
              events: [
                {
                  id: "past-cup-1",
                  title: "共有過去大会",
                  type: "大会",
                  date: "2025-05-10T09:00:00+09:00",
                  venue: "会場",
                  organizer: "旧太郎",
                  capacity: 10,
                  min: 2,
                  fee: 0,
                  feeUnit: "人",
                  players: [
                    { name: "旧太郎", userId: "member-self", paid: true },
                    { name: "花子", userId: "member-other", paid: false },
                  ],
                  waitlist: [],
                  expenses: [{ label: "ボール代", payer: "旧太郎", amount: 3000 }],
                  results: [
                    {
                      opponent: "対戦相手",
                      home: 1,
                      away: 0,
                      goals: [{ scorer: "旧太郎", assist: "花子" }],
                      goalkeepers: [{ name: "旧太郎", saves: 3 }],
                      defenders: ["旧太郎"],
                    },
                  ],
                  mvpVotes: [],
                },
              ],
            },
          }),
      };
    }
    if (target.endsWith("/auth/v1/user")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "member-self",
            email: "self@example.com",
            user_metadata: { full_name: "新太郎" },
          }),
      };
    }
    if (target.endsWith("/rpc/save_team_state")) {
      saves.push(JSON.parse(options.body).p_payload);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ revision: ++revision }),
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  document.querySelector('[data-view="records"]').click();
  document.querySelector('[data-action="mvp-vote"][data-id="past-cup-1"]').click();
  const voterField = document.querySelector("#mvpVoter");
  assert.equal(voterField.tagName, "INPUT");
  assert.equal(voterField.readOnly, true);
  assert.equal(voterField.value, "旧太郎");
  document.querySelector("#mvpCandidate").value = "花子";
  document.querySelector("#saveMvpVote").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.deepEqual(saves.at(-1).events[0].mvpVotes, [
    { voter: "旧太郎", voterId: "member-self", candidate: "花子" },
  ]);

  document.querySelector("#accountButton").click();
  document.querySelector("#accountDisplayName").value = "新太郎";
  document.querySelector("#saveDisplayName").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const renamedEvent = saves.at(-1).events[0];
  assert.equal(renamedEvent.players[0].name, "新太郎");
  assert.equal(renamedEvent.players[0].paid, true);
  assert.equal(renamedEvent.organizer, "新太郎");
  assert.equal(renamedEvent.expenses[0].payer, "新太郎");
  assert.equal(renamedEvent.results[0].goals[0].scorer, "新太郎");
  assert.equal(renamedEvent.results[0].goalkeepers[0].name, "新太郎");
  assert.deepEqual(renamedEvent.results[0].defenders, ["新太郎"]);
  assert.equal(renamedEvent.mvpVotes[0].voter, "新太郎");
  dom.window.close();
});

test("map locate keeps locate button disabled when all venues resolve and restores canvas on error", async () => {
  let failNext = true;
  const dom = boot({
    events: [
      {
        id: "map-err-1",
        title: "マップ大会",
        type: "大会",
        date: "2027-01-10T09:00:00+09:00",
        venue: "新宿スタジアム",
        address: "東京都新宿区",
        capacity: 12,
        min: 8,
        fee: 0,
        feeUnit: "チーム",
        players: [],
        waitlist: [],
        expenses: [],
      },
    ],
  });
  dom.window.L = {
    map: () => ({
      setView() { return this; },
      fitBounds() {},
      invalidateSize() {},
      remove() {},
    }),
    tileLayer: () => ({ addTo() {} }),
    featureGroup: () => ({
      addTo() { return this; },
      clearLayers() {},
      getBounds: () => ({ pad: () => ({}) }),
    }),
    marker: () => ({ bindPopup() { return this; }, addTo() {} }),
  };
  dom.window.fetch = async (_url, options = {}) => {
    if (failNext) {
      failNext = false;
      throw new Error("一時的なエラー");
    }
    const requested = JSON.parse(options.body || "{}").venues || [];
    return {
      ok: true,
      json: async () => ({
        results: requested.map((v, i) => ({
          id: v.id,
          latitude: 35.69 + i * 0.01,
          longitude: 139.7 + i * 0.01,
          label: v.venue || "会場",
          provider: "OpenStreetMap",
        })),
      }),
    };
  };
  const document = dom.window.document;
  document.querySelector('[data-view="map"]').click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 20));
  assert.equal(document.querySelector("#venueMapLocate").disabled, false);

  document.querySelector("#venueMapLocate").click();
  await new Promise((resolve) => dom.window.setTimeout(resolve, 20));
  assert.equal(document.querySelector("#venueMapLocate").disabled, true);
  dom.window.close();
});

test("recovery completion restores auth gate heading and divider, and token_hash links verify via API", async () => {
  const calls = [];
  const dom = new JSDOM(html, {
    url: "https://mfc.test/?token_hash=pkce-hash-1&type=recovery",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  dom.window.MFC_SUPABASE_CONFIG = {
    url: "https://mickey.supabase.co",
    anonKey: "public-anon-key",
  };
  dom.window.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/verify")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: "verified-recovery-jwt" }),
      };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: "member-1" }) };
  };
  dom.window.eval(sharedScript);
  dom.window.eval(script);
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  const document = dom.window.document;
  assert.equal(document.querySelector("#sharedRecoveryCompleteForm").hidden, false);
  document.querySelector("#recoveryPassword").value = "new-password-123";
  document.querySelector("#recoveryPasswordConfirm").value = "new-password-123";
  await document.querySelector("#sharedRecoveryCompleteForm").onsubmit(
    new dom.window.Event("submit", { cancelable: true }),
  );
  assert.equal(document.querySelector(".shared-gate-divider").hidden, false);
  assert.equal(
    document.querySelector("#sharedGate .shared-gate-heading h2").textContent,
    "MICKEY FOOTBALL CLUB",
  );
  assert.ok(calls.some((c) => c.url.endsWith("/auth/v1/verify")));
  dom.window.close();
});
