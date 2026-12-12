const STORE = "playbook_mvp_v1";
const TEAM_NAME = "MICKEY FOOTBALL CLUB";
const SHARED_MODE = Boolean(window.MFCShared?.isConfigured());
const initial = { events: [], currentUser: "", teamMembers: [] };
const PLACEHOLDER_MEMBER = "健太";
let registeredMembers = [];
let guestMode = Boolean(SHARED_MODE && window.MFCShared?.isAnonymous());
let sharedTeam = null;
let sharedSaveQueue = Promise.resolve();
let sharedSavePending = 0;
let sharedRefreshTimer = null;
let lastSyncedPayload = null;
let localMigrationState = null;
const importedFchannelEvent = {
  id: "fch-35842",
  title:
    "[完売]Ankerフロンタウン生田・川崎 8人制サッカー大会（ソサイチルール採用）",
  type: "大会",
  date: "2026-12-13T09:00:00+09:00",
  venue: "Anker フロンタウン生田（ソサイチ）",
  address: "神奈川県川崎市多摩区生田1-1-1",
  capacity: 12,
  min: 8,
  fee: 36000,
  feeUnit: "チーム",
  organizer: "",
  description:
    "【Fチャンネル掲載情報】開催時間：9:00〜12:00\n大会状況：完売・予約終了（外部サイトでの申込受付は終了）\n注意：アプリ内の参加登録はチーム内メンバー管理用で、大会主催者への申込ではありません。\n大会要項上、参加人数の上限なし。アプリ内の初期募集定員12人はチーム用設定です（編集可）。\n大会ページ記載：スパイク使用可、試合中もコート横のボールでウォームアップ可能。\n大会レギュレーション：各チーム4〜5試合、最低保証時間48分、2人審判制。試合時間は7分ハーフまたは12分1本（参加チーム数によって変更の可能性あり）。\n会場アクセス：JR南武線 中野島駅から徒歩15分／小田急線 生田駅から徒歩15分（生田駅からは坂道に注意）。有料駐車場あり。",
  source: "https://www.f-channel.net/event/35842/",
  sourceStatus: "完売・予約終了",
  players: [],
  waitlist: [],
  result: null,
  expenses: [],
};
const importedFchannelEvent35572 = {
  id: "fch-35572",
  title: "横浜・北新横浜｜8人制ソサイチ大会",
  type: "大会",
  date: "2026-12-27T09:00:00+09:00",
  venue: "神奈川｜あおばスカイフィールド",
  address: "神奈川県横浜市港北区北新横浜1-12",
  capacity: 12,
  min: 8,
  fee: 37000,
  feeUnit: "チーム",
  organizer: "",
  description:
    "【Fチャンネル掲載情報】開催時間：9:00〜12:00\n公式受付状況：残り2チーム（取得時点）。大会主催者への申込みは公式ページから別途必要です。\n大会形式：8人制サッカー（ソサイチルール採用）。各チーム4〜5試合、最低保証時間48分。7分ハーフまたは12分1本（参加チーム数により変更あり）、2人審判制。スパイク使用可。\n会場：北新横浜駅から徒歩3分。駐車場あり。\nアプリ内の定員12人・最低開催人数8人はチーム内の管理用設定です。大会要項上、参加人数の上限はありません。",
  source: "https://www.f-channel.net/event/35572/",
  sourceStatus: "残り2チーム（公式受付）",
  sourceProvider: "fchannel",
  sourceId: "35572",
  sourceFetchedAt: "2026-11-29T13:00:00.000Z",
  players: [
    { name: "ラン", paid: false },
    { name: "Hiroki Onozeki", paid: false },
    { name: "Tokio Uchida", paid: false },
    { name: "KEITA", paid: false },
    { name: "Sota", paid: false },
    { name: "鳥居 克至", paid: false },
  ],
  waitlist: [],
  result: null,
  expenses: [],
};
let state;
try {
  localMigrationState = JSON.parse(localStorage.getItem(STORE));
} catch {
  localMigrationState = null;
}
state =
  SHARED_MODE || !localMigrationState ? { ...initial } : localMigrationState;
if (!state || typeof state !== "object" || Array.isArray(state))
  state = { ...initial };
let dataChanged = false;
if (!Array.isArray(state.events)) {
  state.events = [];
  dataChanged = true;
}
function syncParticipationFee(event) {
  if (!Array.isArray(event.expenses)) event.expenses = [];
  const fee = Math.max(0, Number(event.fee) || 0);
  const participants = Array.isArray(event.players) ? event.players.length : 0;
  const amount = event.feeUnit === "人" ? fee * participants : fee;
  let entry = event.expenses.find(
    (expense) => expense.autoType === "participation-fee",
  );
  if (!amount) {
    if (entry)
      event.expenses = event.expenses.filter((expense) => expense !== entry);
    return;
  }
  if (!entry) {
    entry = {
      label: "参加費（自動）",
      amount,
      payer: event.organizer || "主催者",
      autoType: "participation-fee",
    };
    event.expenses.push(entry);
  } else {
    entry.label = "参加費（自動）";
    entry.amount = amount;
    entry.payer = event.organizer || "主催者";
  }
}
function inferTournamentOverview(text) {
  const description = String(text || "");
  const sides = description.match(/(\d{1,2})人制/);
  const match = description.match(
    /\d{1,2}分(?:ハーフ|1本)(?:\s*(?:または|\/|or)\s*\d{1,2}分(?:ハーフ|1本))?/i,
  );
  const matchCount = description.match(
    /\d{1,2}(?:[〜～\-]\d{1,2})?試合(?:保証)?/,
  );
  const champion = /優勝.{0,16}(?:賞品|景品)|(?:賞品|景品).{0,16}優勝/.test(
    description,
  );
  const miniGame =
    /ミニゲーム.{0,16}(?:賞品|景品)|(?:賞品|景品).{0,16}ミニゲーム/.test(
      description,
    );
  const prize =
    champion && miniGame
      ? "優勝・ミニゲーム賞品"
      : champion
        ? "優勝賞品"
        : miniGame
          ? "ミニゲーム賞品"
          : /賞品|景品/.test(description)
            ? "その他"
            : "";
  const spikes = /スパイク(?:使用)?不可|スパイク禁止/.test(description)
    ? "使用不可"
    : /スパイク(?:使用)?可/.test(description)
      ? "使用可"
      : "";
  return {
    playersPerSide: sides?.[1] || "",
    matchFormat: match?.[0]?.trim() || "",
    matchCount: matchCount?.[0] || "",
    prize,
    prizeDetails: "",
    spikes,
  };
}
const normalizedEvents = state.events
  .filter(
    (event) => event && typeof event === "object" && !Array.isArray(event),
  )
  .map((event, index) => {
    const capacity = Math.max(1, Number(event.capacity) || 12);
    const players = Array.isArray(event.players) ? event.players : [];
    const waitlist = Array.isArray(event.waitlist) ? event.waitlist : [];
    const expenses = Array.isArray(event.expenses) ? event.expenses : [];
    const description = String(event.description || "");
    const inferredOverview =
      event.type === "大会" ? inferTournamentOverview(description) : {};
    const rawOverview =
      event.overview && typeof event.overview === "object"
        ? event.overview
        : inferredOverview;
    const overview = {
      playersPerSide: String(rawOverview.playersPerSide || ""),
      matchFormat: String(rawOverview.matchFormat || ""),
      matchCount: String(rawOverview.matchCount || ""),
      prize: String(rawOverview.prize || ""),
      prizeDetails: String(rawOverview.prizeDetails || ""),
      spikes: String(rawOverview.spikes || ""),
    };
    const normalized = {
      ...event,
      id: String(event.id || `legacy-${index + 1}`),
      title: String(event.title || "名称未設定のイベント"),
      type: String(event.type || "練習会"),
      date: Number.isNaN(Date.parse(event.date))
        ? new Date().toISOString()
        : event.date,
      venue: String(event.venue || "会場未設定"),
      address: String(event.address || ""),
      capacity,
      min: Math.min(capacity, Math.max(1, Number(event.min) || 1)),
      fee: Math.max(0, Number(event.fee) || 0),
      feeUnit: String(event.feeUnit || "人"),
      organizer: String(
        event.organizer === PLACEHOLDER_MEMBER
          ? ""
          : event.organizer || state.currentUser || "主催者",
      ),
      description,
      overview,
      players: players
        .filter(
          (person) =>
            person &&
            (typeof person === "object" || typeof person === "string"),
        )
        .map((person) =>
          typeof person === "string"
            ? { name: person, paid: false }
            : {
                ...person,
                name: String(person.name || ""),
                paid: Boolean(person.paid),
              },
        )
        .filter((person) => person.name && person.name !== PLACEHOLDER_MEMBER),
      waitlist: waitlist
        .filter(
          (person) =>
            person &&
            (typeof person === "object" || typeof person === "string"),
        )
        .map((person) =>
          typeof person === "string"
            ? { name: person, paid: false }
            : {
                ...person,
                name: String(person.name || ""),
                paid: Boolean(person.paid),
              },
        )
        .filter((person) => person.name && person.name !== PLACEHOLDER_MEMBER),
      expenses: expenses
        .filter((expense) => expense && typeof expense === "object")
        .map((expense) => ({
          ...expense,
          label: String(expense.label || "経費"),
          payer: String(
            expense.payer === PLACEHOLDER_MEMBER
              ? "主催者"
              : expense.payer || "未設定",
          ),
          amount: Math.max(0, Number(expense.amount) || 0),
        })),
    };
    syncParticipationFee(normalized);
    if (JSON.stringify(normalized) !== JSON.stringify(event))
      dataChanged = true;
    return normalized;
  });
if (normalizedEvents.length !== state.events.length) dataChanged = true;
state.events = normalizedEvents;
if (
  typeof state.currentUser !== "string" ||
  !state.currentUser.trim() ||
  state.currentUser === PLACEHOLDER_MEMBER
) {
  state.currentUser = initial.currentUser;
  dataChanged = true;
}
if (!Array.isArray(state.teamMembers) || state.teamMembers.length) {
  state.teamMembers = [];
  dataChanged = true;
}
const demoIds = new Set(["e1", "e2", "e3"]);
const cleanEvents = state.events.filter((event) => !demoIds.has(event.id));
if (cleanEvents.length !== state.events.length) {
  state.events = cleanEvents;
  dataChanged = true;
}
function syncImportedEvent(canonical) {
  const existing = state.events.find((e) => e.source === canonical.source);
  if (!existing) {
    const imported = {
      ...canonical,
      overview:
        canonical.overview || inferTournamentOverview(canonical.description),
    };
    syncParticipationFee(imported);
    state.events.push(imported);
    dataChanged = true;
    return;
  }
  // Refresh source-owned fields when the bundled import is corrected, but retain the team's roster and settings.
  for (const key of [
    "title",
    "date",
    "type",
    "venue",
    "address",
    "fee",
    "feeUnit",
    "sourceStatus",
    "sourceProvider",
    "sourceId",
    "sourceFetchedAt",
  ]) {
    if (existing[key] !== canonical[key]) {
      existing[key] = canonical[key];
      dataChanged = true;
    }
  }
  const expenseSnapshot = JSON.stringify(existing.expenses);
  syncParticipationFee(existing);
  if (expenseSnapshot !== JSON.stringify(existing.expenses)) dataChanged = true;
}
if (!SHARED_MODE) {
  syncImportedEvent(importedFchannelEvent);
  syncImportedEvent(importedFchannelEvent35572);
}
if (dataChanged && !SHARED_MODE) {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch (error) {
    console.warn("PLAYBOOK could not migrate browser storage", error);
  }
}
let activeView = "dashboard",
  selectedEvent = null,
  filterText = "",
  filterStatus = "all",
  tournamentSearch = "",
  historySearch = "",
  toastTimer,
  calendarCursor = null,
  selectedCalendarDay = "",
  localRecoveryPrompted = false;
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const safeHttpsUrl = (value) => {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
};
const JAPAN_TZ = "Asia/Tokyo";
const tokyoParts = (value) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: JAPAN_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(value))
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, p.value]),
  );
const fmtDate = (value, opts = {}) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone: JAPAN_TZ,
    month: "numeric",
    day: "numeric",
    weekday: "short",
    ...opts,
  }).format(new Date(value));
const fmtTime = (value) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone: JAPAN_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
const tokyoDateInput = (value) => {
  const p = tokyoParts(value);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const toJstISOString = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return new Date().toISOString();
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = hasTimezone
    ? raw
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)
      ? `${raw}:00+09:00`
      : `${raw}+09:00`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime()))
    throw new Error("開催日時の形式が正しくありません。");
  return parsed.toISOString();
};
const tokyoDayNumber = (value) => Number(tokyoParts(value).day);
const tokyoDayStamp = (value) => {
  const p = tokyoParts(value);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
};
const yen = (n) => new Intl.NumberFormat("ja-JP").format(Number(n) || 0);
const feeLabel = (e) => `¥${yen(e.fee)} / ${e.feeUnit || "人"}`;
const initials = (name) => String(name || "?").slice(0, 1);
const dayDiff = (date) =>
  Math.round((tokyoDayStamp(date) - tokyoDayStamp(new Date())) / 86400000);
const isPastTournament = (event) =>
  event?.type === "大会" && new Date(event.date) < new Date();
const statusOf = (e) =>
  new Date(e.date) < new Date()
    ? "done"
    : /受付終了|完売|満席/.test(e.sourceStatus || "")
      ? "closed"
      : e.players.length >= e.capacity
        ? "full"
        : "open";
const statusText = (s) =>
  ({ open: "募集中", full: "定員", closed: "公式受付終了", done: "終了" })[s] ||
  s;
const badge = (s) => `<span class="tag tag-${s}">${statusText(s)}</span>`;
const externalStatusMarkup = (s) =>
  `<span class="external-flag ${/受付終了|完売|満席/.test(s) ? "tag-closed" : /残り|あと|待ち/.test(s) ? "tag-wait" : "tag-open"}">公式：${esc(s)}</span>`;
const eventById = (id) => state.events.find((e) => e.id === id);
function currentMemberId() {
  return guestMode
    ? ""
    : String(window.MFCShared?.getSession()?.user?.id || "");
}
function myParticipationState(event) {
  const memberId = currentMemberId();
  if (!SHARED_MODE || guestMode || !memberId) return null;
  const matchesCurrentMember = (person) =>
    person.userId === memberId ||
    (!person.userId && person.name === state.currentUser);
  if (event.players.some(matchesCurrentMember))
    return { kind: "registered", label: "参加登録済み", compact: "参加" };
  if (event.waitlist.some(matchesCurrentMember))
    return { kind: "waitlisted", label: "キャンセル待ち", compact: "待ち" };
  return { kind: "not-registered", label: "未登録", compact: "未登録" };
}
function myParticipationBadge(event) {
  const participation = myParticipationState(event);
  return participation
    ? `<span class="member-registration-badge is-${participation.kind}">${participation.label}</span>`
    : "";
}
function paymentControlMarkup(event, person, index, each) {
  if (!SHARED_MODE)
    return `<label class="payment-check"><input type="checkbox" data-paid-index="${index}" data-id="${esc(event.id)}" ${person.paid ? "checked" : ""}><span>${person.paid ? "支払済み" : `¥${yen(each)} 未払い`}</span></label>`;
  if (guestMode) return '<span class="member-only-data">メンバー限定</span>';
  if (!currentMemberId() || person.userId !== currentMemberId())
    return '<span class="member-only-data">本人のみ</span>';
  return `<label class="payment-check"><input type="checkbox" data-paid-index="${index}" data-id="${esc(event.id)}" ${person.paid ? "checked" : ""}><span>${person.paid ? "支払済み" : `¥${yen(each)} 未払い`}</span></label>`;
}
function persist() {
  if (SHARED_MODE) {
    if (!sharedTeam) {
      notify("共有チームに接続してから保存してください。");
      return false;
    }
    const snapshot = JSON.parse(JSON.stringify(state));
    sharedSavePending++;
    sharedSaveQueue = sharedSaveQueue.then(async () => {
      try {
        const result = await window.MFCShared.saveTeamState(snapshot);
        sharedTeam.revision = result.revision;
        lastSyncedPayload = snapshot;
      } catch (error) {
        console.error("Shared team save failed", error);
        if (!window.MFCShared.getSession()?.access_token) {
          showSharedAuthGate(
            "セッションが切れました。もう一度ログインしてください。",
          );
        } else if (
          error.code === "40001" ||
          /STATE_CONFLICT/.test(error.message)
        ) {
          notify(
            "他のメンバーの更新と重なりました。最新データを再読み込みします。",
          );
          setTimeout(() => syncSharedState(false, { force: true }), 200);
        } else {
          notify(`共有保存に失敗しました: ${error.message}`);
          if (lastSyncedPayload) {
            state = normalizeSharedPayload(
              JSON.parse(JSON.stringify(lastSyncedPayload)),
              sharedDisplayName(),
            );
            render();
            if (selectedEvent && $("#modalRoot .event-detail-modal"))
              refreshDetail(selectedEvent);
          }
          setTimeout(() => syncSharedState(true, { force: true }), 200);
        }
      } finally {
        sharedSavePending = Math.max(0, sharedSavePending - 1);
      }
    });
    return true;
  }
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("PLAYBOOK could not save browser storage", error);
    notify("保存できませんでした。端末の空き容量をご確認ください。");
    return false;
  }
}
function notify(text) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
function setSidebarOpen(isOpen) {
  $("#sidebar").classList.toggle("open", isOpen);
  $("#sidebarScrim").hidden = !isOpen;
  $("#mobileMenu").setAttribute("aria-expanded", String(isOpen));
  $("#mobileMenu").setAttribute(
    "aria-label",
    isOpen ? "メニューを閉じる" : "メニューを開く",
  );
  document.body.classList.toggle("menu-open", isOpen);
}
function go(view) {
  const focusEventList = view === "events";
  if (focusEventList) view = "dashboard";
  if (view !== "map") venueAutoLookupDone = false;
  activeView = view;
  $$(".view").forEach((x) =>
    x.classList.toggle("active", x.id === `view-${view}`),
  );
  $$(".nav-item").forEach((x) =>
    x.classList.toggle("active", x.dataset.view === view),
  );
  $("#crumb").textContent = {
    dashboard: "概要",
    calendar: "カレンダー",
    events: "イベント管理",
    tournaments: "大会検索",
    settlement: "会計",
    map: "大会マップ",
    history: "過去の大会",
    records: "チーム記録",
  }[view];
  setSidebarOpen(false);
  render();
  if (focusEventList)
    requestAnimationFrame(() => {
      const eventList = $("#dashboardEvents");
      eventList?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });
}
function render() {
  $("#eventCount").textContent = state.events.filter(
    (e) => dayDiff(e.date) >= 0,
  ).length;
  $("#pastTournamentCount").textContent = state.events.filter(
    (event) => event.type === "大会" && dayDiff(event.date) < 0,
  ).length;
  $("#todayLabel").textContent = new Intl.DateTimeFormat("ja-JP", {
    timeZone: JAPAN_TZ,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date());
  if (activeView === "dashboard") {
    renderDashboard();
    renderEvents();
  } else if (activeView === "calendar") {
    renderCalendar();
  } else if (activeView === "tournaments") {
    renderTournaments();
  } else if (activeView === "settlement") {
    renderSettlement();
  } else if (activeView === "map") {
    renderVenueMap();
  } else if (activeView === "history") {
    renderHistory();
  } else if (activeView === "records") {
    renderRecords();
  }
}
function heading(kicker, title, description, button = "") {
  return `<div class="page-heading"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${description}</p></div>${button}</div>`;
}
function calendarKey(value) {
  const p = tokyoParts(value);
  return `${p.year}-${p.month}-${p.day}`;
}
function renderCalendar() {
  const el = $("#view-calendar");
  if (!el) return;
  const today = tokyoParts(new Date());
  if (!calendarCursor)
    calendarCursor = new Date(
      Date.UTC(Number(today.year), Number(today.month) - 1, 1),
    );
  if (!selectedCalendarDay)
    selectedCalendarDay = `${today.year}-${today.month}-${today.day}`;
  const year = calendarCursor.getUTCFullYear(),
    month = calendarCursor.getUTCMonth(),
    first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7,
    days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate(),
    rows = Math.ceil((offset + days) / 7),
    total = rows * 7;
  const todayKey = `${today.year}-${today.month}-${today.day}`;
  const monthLabel = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
  }).format(first);
  const calendarCells = Array.from({ length: total }, (_, i) => {
    const date = new Date(Date.UTC(year, month, 1 - offset + i)),
      key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
    const items = state.events
      .filter((e) => calendarKey(e.date) === key)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    const eventNames = items
      .map((event) => `${event.title}、${event.venue}`)
      .join("、");
    const preview = items
      .slice(0, 2)
      .map((event) => {
        const mine = myParticipationState(event);
        return `<span class="calendar-day-event ${event.type === "大会" ? "tournament" : ""} ${statusOf(event)} ${mine ? `mine-${mine.kind}` : ""}" title="${esc(`${event.title} · ${event.venue}`)}"><strong>${esc(event.title)}</strong><small>${esc(event.venue)}</small>${mine ? `<i class="calendar-day-member-state is-${mine.kind}">${mine.compact}</i>` : ""}</span>`;
      })
      .join("");
    return `<button class="calendar-day ${date.getUTCMonth() !== month ? "other-month" : ""} ${key === todayKey ? "today" : ""} ${key === selectedCalendarDay ? "selected" : ""} ${items.length ? "has-events" : ""}" aria-label="${esc(`${key}${items.length ? `、${eventNames}、予定${items.length}件` : "、予定なし"}`)}" data-calendar-day="${key}"><span class="calendar-day-top"><span class="calendar-day-num">${date.getUTCDate()}</span>${items.length ? `<span class="calendar-day-count">${items.length}件</span>` : ""}</span>${items.length ? `<span class="calendar-day-events">${preview}${items.length > 2 ? `<span class="calendar-day-more">ほか ${items.length - 2}件</span>` : ""}</span>` : ""}</button>`;
  }).join("");
  const selected = new Date(`${selectedCalendarDay}T12:00:00+09:00`);
  const selectedLabel = fmtDate(selected, {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  const selectedEvents = state.events
    .filter((e) => calendarKey(e.date) === selectedCalendarDay)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  el.innerHTML = `${heading("チームカレンダー", "カレンダー", "日付から予定を見つける", `<button class="btn btn-primary" data-action="create">＋ イベントを作成</button>`)}<section class="calendar-layout"><div class="panel calendar-panel"><div class="calendar-toolbar"><button class="icon-button" data-calendar-shift="-1" aria-label="前の月">‹</button><h2>${monthLabel}</h2><button class="icon-button" data-calendar-shift="1" aria-label="次の月">›</button><button class="btn btn-light btn-sm" data-calendar-today>今日</button></div><div class="calendar-weekdays">${["月", "火", "水", "木", "金", "土", "日"].map((d, i) => `<span class="${i === 6 ? "sunday" : ""}">${d}</span>`).join("")}</div><div class="calendar-grid">${calendarCells}</div><div class="calendar-legend"><span><i class="open"></i>募集中</span><span><i class="closed"></i>受付終了</span><span><i class="done"></i>終了</span></div></div><aside class="panel calendar-agenda"><div class="calendar-agenda-head"><div><div class="eyebrow">選択中の日</div><h2>${selectedLabel}</h2></div><button class="icon-button" data-action="calendar-create" title="選択した日にイベントを作成" aria-label="選択した日にイベントを作成">＋</button></div>${selectedEvents.length ? `<div class="calendar-event-list">${selectedEvents.map((e) => `<button class="calendar-event" data-open="${esc(e.id)}"><span class="calendar-event-time">${fmtTime(e.date)}</span><span class="calendar-event-main"><strong>${esc(e.title)}</strong><small>${esc(e.venue)}</small></span>${myParticipationBadge(e)}${badge(statusOf(e))}</button>`).join("")}</div>` : `<div class="calendar-empty"><span>▦</span><p>この日の予定はありません</p><button class="btn btn-light btn-sm" data-action="calendar-create">＋ イベントを作成</button></div>`}</aside></section>`;
}
function renderDashboard() {
  const el = $("#view-dashboard");
  if (!el) return;
  const future = state.events
    .filter((event) => dayDiff(event.date) >= 0)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const activeFuture = future.filter((event) => statusOf(event) === "open");
  const totalPlayers = future.reduce(
    (sum, event) => sum + event.players.length,
    0,
  );
  const queued = future.reduce((sum, event) => sum + event.waitlist.length, 0);
  const next = future[0];
  const totalExpenses = state.events.reduce(
    (sum, event) =>
      sum +
      event.expenses.reduce(
        (eventSum, expense) => eventSum + Number(expense.amount || 0),
        0,
      ),
    0,
  );
  const countdown = next ? Math.max(0, dayDiff(next.date)) : null;
  const hero = next
    ? `<section class="home-hero" data-open="${esc(next.id)}"><div class="hero-pitch-lines"></div><div class="hero-inner"><div class="hero-kicker"><span class="hero-live-dot"></span > 次の予定 <span class="hero-separator">/</span> ${esc(next.type.toUpperCase())}</div><div class="hero-main"><div class="hero-copy"><div class="hero-date-line">${fmtDate(next.date, { month: "long", day: "numeric", weekday: "short" })} <span>${fmtTime(next.date)} 開始</span></div><h2>${esc(next.title)}</h2><div class="hero-venue">⌖　${esc(next.venue)}</div></div><div class="hero-countdown"><span>開催まで</span><strong>${countdown === 0 ? "本日" : countdown}<small>${countdown === 0 ? "" : "日"}</small></strong></div></div><div class="hero-bottom"><div class="hero-roster"><div class="hero-roster-label"><span>参加メンバー</span><strong>${next.players.length}<i> / ${next.capacity}人</i></strong></div><div class="hero-progress"><span style="width:${Math.min(100, (next.players.length / Math.max(1, next.capacity)) * 100)}%"></span></div><small>${next.players.length < next.min ? `開催まであと${next.min - next.players.length}人` : `あと${Math.max(0, next.capacity - next.players.length)}枠`}${next.waitlist.length ? ` · 待ち ${next.waitlist.length}人` : ""}</small></div><button class="hero-open" data-open="${esc(next.id)}">イベント詳細を見る <span>↗</span></button></div></div><div class="hero-ball" aria-hidden="true">⚽</div></section>`
    : `<section class="home-hero home-hero-empty"><div class="hero-pitch-lines"></div><div class="hero-inner"><div class="hero-kicker">次の予定</div><div class="hero-copy"><h2>次の予定をつくりましょう。</h2><p>練習会や大会を追加して、チームに共有できます。</p></div></div><div class="hero-ball" aria-hidden="true">⚽</div></section>`;

  el.innerHTML = `<section class="home-welcome"><div><div class="eyebrow">MICKEY FOOTBALL CLUB · TEAM SPACE</div><h1>おかえりなさい、${esc(state.currentUser || "メンバー")}さん。</h1><p>チームの予定と参加状況</p></div><div class="home-welcome-actions"><button class="btn btn-primary" data-action="create">＋ イベントを作成</button></div></section>${hero}<section class="home-stats"><article class="home-stat"><span class="home-stat-icon">◷</span><div><small>開催予定</small><strong>${future.length}<i>件</i></strong></div><span class="home-stat-foot">UPCOMING</span></article><article class="home-stat"><span class="home-stat-icon">♧</span><div><small>参加登録</small><strong>${totalPlayers}<i>人</i></strong></div><span class="home-stat-foot">PLAYERS</span></article><article class="home-stat"><span class="home-stat-icon">⌛</span><div><small>キャンセル待ち</small><strong>${queued}<i>人</i></strong></div><span class="home-stat-foot">WAITLIST</span></article><article class="home-stat"><span class="home-stat-icon">￥</span><div><small>立替経費</small><strong>¥${yen(totalExpenses)}</strong></div><span class="home-stat-foot">TEAM EXPENSE</span></article></section><div class="home-columns"><section id="dashboardEvents" class="dashboard-events-panel"></section><aside class="home-aside"><section class="home-team-panel"><div class="home-section-head compact"><div><div class="eyebrow">TEAM CHECK-IN</div><h2>チームの状況</h2></div><span class="team-status-chip"><i></i> ACTIVE</span></div><div class="team-check-row"><span class="check-symbol">◎</span><div><strong>${activeFuture.length}件 <small>募集中</small></strong><p>メンバーの参加を受付中</p></div><button class="text-link" data-go="events">確認 →</button></div><div class="team-check-row wait"><span class="check-symbol">⌛</span><div><strong>${queued}人 <small>キャンセル待ち</small></strong><p>${queued ? "待ちリストを確認" : "待ちリストは空です"}</p></div><button class="text-link" data-go="events">確認 →</button></div></section><section class="home-shortcuts"><div class="eyebrow">QUICK ACCESS</div><button class="shortcut-row" data-go="tournaments"><span class="shortcut-icon">♛</span><span><strong>大会を探す</strong><small>大会情報を確認・取り込み</small></span><b aria-hidden="true">↗</b></button><button class="shortcut-row" data-go="settlement"><span class="shortcut-icon money">￥</span><span><strong>会計・精算</strong><small>立替と支払い状況を確認</small></span><b aria-hidden="true">↗</b></button></section></aside></div>`;
}

function card(e) {
  const status = statusOf(e),
    fills = Math.min(100, (e.players.length / Math.max(1, e.capacity)) * 100),
    d = new Date(e.date);
  const names = e.players
    .slice(0, 3)
    .map(
      (p) =>
        `<span class="member-bubble" title="${esc(p.name)}">${esc(initials(p.name))}</span>`,
    )
    .join("");
  const memberCaption = e.players.length
    ? `${e.players
        .slice(0, 2)
        .map((p) => esc(p.name))
        .join(
          "、",
        )}${e.players.length > 2 ? ` ほか${e.players.length - 2}人` : ""}`
    : "参加者を募集中";
  return `<article class="event-card redesigned-event-card" data-open="${esc(e.id)}"><div class="event-card-top"><div class="event-date-tile"><small>${new Intl.DateTimeFormat("en", { timeZone: JAPAN_TZ, month: "short" }).format(d).toUpperCase()}</small><strong>${String(tokyoDayNumber(e.date)).padStart(2, "0")}</strong><span>${fmtDate(e.date, { weekday: "short" })}</span><i>${fmtTime(e.date)}</i></div><div class="event-card-heading"><div class="event-card-chips"><span class="event-kind-chip">${esc(e.type)}</span>${badge(status)}${myParticipationBadge(e)}</div><h3>${esc(e.title)}</h3><p class="event-card-venue"><span>⌖</span>${esc(e.venue)}</p>${e.sourceStatus && statusOf(e) !== "closed" ? externalStatusMarkup(e.sourceStatus) : ""}</div><span class="event-card-chevron">↗</span></div><div class="event-card-metrics"><div class="event-card-metric"><span>参加費</span><strong>${feeLabel(e)}</strong></div><div class="event-card-metric"><span>開催最低人数</span><strong>${e.min}<small>人</small></strong></div><div class="event-card-metric"><span>キャンセル待ち</span><strong>${e.waitlist.length}<small>人</small></strong></div></div><div class="event-capacity"><div class="event-capacity-label"><span>参加状況</span><strong>${e.players.length}<i> / ${e.capacity}人</i></strong></div><div class="event-capacity-track"><span style="width:${fills}%"></span></div><small>${e.players.length < e.min ? `開催まであと${e.min - e.players.length}人` : `あと${Math.max(0, e.capacity - e.players.length)}枠`}</small></div><div class="event-card-footer"><div class="event-card-members"><div class="avatar-stack">${names}</div><span class="member-preview-caption">${memberCaption}</span></div><span class="event-card-action">詳細を確認 <b>→</b></span></div></article>`;
}
function renderEvents() {
  const el = $("#dashboardEvents");
  if (!el) return;
  const filtered = state.events
    .filter(
      (event) =>
        !(event.type === "大会" && dayDiff(event.date) < 0) &&
        `${event.title} ${event.venue} ${event.type}`
          .toLowerCase()
          .includes(filterText.toLowerCase()) &&
        (filterStatus === "all" || statusOf(event) === filterStatus),
    )
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const listMarkup = filtered.length
    ? `<div class="event-grid">${filtered.map(card).join("")}</div>`
    : `<div class="empty-state"><div class="empty-icon">⌕</div><strong>${filterText ? "イベントが見つかりません" : "予定はまだありません"}</strong><p>${filterText ? "検索条件を変えてみてください。" : "練習会や大会を追加すると、ここに一覧表示されます。"}</p></div>`;
  const existingList = $("#dashboardEventsList");
  const existingCount = $("#dashboardEventsCount");
  if (existingList && existingCount && $("#eventSearch")) {
    existingCount.textContent = String(filtered.length);
    existingList.innerHTML = listMarkup;
    return;
  }
  el.innerHTML = `<section class="panel dashboard-events-card"><div class="dashboard-events-head"><div><div class="eyebrow">イベント一覧</div><h2>予定とイベント管理</h2><p>すべての予定をここで検索・管理</p></div><span class="finance-count" id="dashboardEventsCount">${filtered.length}</span></div><div class="dashboard-event-toolbar"><input class="search-input" id="eventSearch" aria-label="イベントを検索" placeholder="イベント名・会場を検索" value="${esc(filterText)}"><select class="select-input" id="eventFilter" aria-label="開催状況で絞り込み"><option value="all" ${filterStatus === "all" ? "selected" : ""}>すべて</option><option value="open" ${filterStatus === "open" ? "selected" : ""}>募集中</option><option value="full" ${filterStatus === "full" ? "selected" : ""}>定員</option><option value="closed" ${filterStatus === "closed" ? "selected" : ""}>公式受付終了</option><option value="done" ${filterStatus === "done" ? "selected" : ""}>終了</option></select></div><div id="dashboardEventsList">${listMarkup}</div></section>`;
  $("#eventSearch").oninput = (event) => {
    filterText = event.target.value;
    renderEvents();
  };
  $("#eventFilter").onchange = (event) => {
    filterStatus = event.target.value;
    renderEvents();
  };
}

function renderHistory() {
  const el = $("#view-history");
  if (!el) return;
  const past = state.events
    .filter((event) => event.type === "大会" && dayDiff(event.date) < 0)
    .filter((event) =>
      `${event.title} ${event.venue} ${event.address} ${event.description}`
        .toLowerCase()
        .includes(historySearch.toLowerCase()),
    )
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const listMarkup = past.length
    ? `<div class="event-grid">${past.map(card).join("")}</div>`
    : `<div class="empty-state"><div class="empty-icon">◷</div><strong>${historySearch ? "大会が見つかりません" : "過去開催の大会はありません"}</strong><p>${historySearch ? "検索条件を変えてみてください。" : "大会日が過ぎると、ここに自動で移動します。"}</p></div>`;
  const existingList = $("#historyTournamentList");
  const existingCount = $("#historyTournamentCount");
  if (existingList && existingCount && $("#historyTournamentSearch")) {
    existingCount.textContent = `${past.length}件`;
    existingList.innerHTML = listMarkup;
    return;
  }
  el.innerHTML =
    heading("大会記録", "過去の大会", "開催日を過ぎた大会の情報は削除せず、ここに保管します。") +
    `<section class="panel history-tournaments-panel"><div class="section-row tournament-list-head"><h2>大会履歴 <span class="muted" id="historyTournamentCount">${past.length}件</span></h2><input class="search-input" id="historyTournamentSearch" aria-label="過去の大会を検索" placeholder="大会名・会場を検索" value="${esc(historySearch)}"></div><div id="historyTournamentList">${listMarkup}</div></section>`;
  $("#historyTournamentSearch").oninput = (event) => {
    historySearch = event.target.value;
    renderHistory();
  };
}

function eventMatchResults(event) {
  return Array.isArray(event.results) && event.results.length
    ? event.results
    : event.result
      ? [event.result]
      : [];
}
function openMvpVote(event) {
  if (SHARED_MODE && guestMode)
    return notify("MVP投票はメンバーログインが必要です");
  const members = [...new Set(event.players.map((person) => String(person.name || "").trim()).filter(Boolean))];
  if (!members.length)
    return notify("投票の前に、大会詳細から参加メンバーを登録してください");
  const votes = Array.isArray(event.mvpVotes) ? event.mvpVotes : [];
  const candidates = members.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("");
  const memberId = currentMemberId();
  const isSharedMember = Boolean(SHARED_MODE && !guestMode && memberId);
  const lockedVoterName = String(state.currentUser || sharedDisplayName()).trim();
  const voterField = isSharedMember
    ? `<label class="form-field full">投票するメンバー<input class="form-input" id="mvpVoter" value="${esc(lockedVoterName)}" readonly></label>`
    : `<label class="form-field full">投票するメンバー<select class="form-select" id="mvpVoter">${members
        .map((name) => {
          const prior = votes.find((vote) => vote.voter === name);
          return `<option value="${esc(name)}" ${prior ? `data-current-vote="${esc(prior.candidate)}"` : ""}>${esc(name)}${prior ? "（投票済み）" : ""}</option>`;
        })
        .join("")}</select></label>`;
  openModal(
    "大会MVPに投票",
    `${event.title} · 1人1票。あとから変更できます。`,
    `<div class="form-grid">${voterField}<label class="form-field full">MVPに選ぶメンバー<select class="form-select" id="mvpCandidate">${candidates}</select></label></div>`,
    `<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="saveMvpVote">投票する</button>`,
  );
  const voterInput = $("#mvpVoter");
  if (isSharedMember) {
    const prior = votes.find(
      (vote) => vote.voterId === memberId || (!vote.voterId && vote.voter === lockedVoterName),
    );
    if (prior && members.includes(prior.candidate))
      $("#mvpCandidate").value = prior.candidate;
  } else {
    const restoreVote = () => {
      const selected = voterInput.selectedOptions[0];
      const prior = selected?.dataset.currentVote;
      if (prior && members.includes(prior)) $("#mvpCandidate").value = prior;
    };
    voterInput.onchange = restoreVote;
    restoreVote();
  }
  $("#saveMvpVote").onclick = () => {
    const voter = isSharedMember ? lockedVoterName : voterInput.value;
    const candidate = $("#mvpCandidate").value;
    if ((!isSharedMember && !members.includes(voter)) || !voter || !members.includes(candidate))
      return notify("投票するメンバーとMVPを選んでください");
    const previous = event.mvpVotes;
    const nextVote = isSharedMember
      ? { voter, voterId: memberId, candidate }
      : { voter, candidate };
    event.mvpVotes = [
      ...votes.filter((vote) =>
        isSharedMember
          ? vote.voterId !== memberId && !(!vote.voterId && vote.voter === voter)
          : vote.voter !== voter,
      ),
      nextVote,
    ];
    if (!persist()) {
      event.mvpVotes = previous;
      return;
    }
    closeModal();
    renderRecords();
    notify(`${voter}さんのMVP投票を保存しました`);
  };
}
function renderRecords() {
  const el = $("#view-records");
  if (!el) return;
  const goalStats = new Map();
  const assistStats = new Map();
  const saveStats = new Map();
  const cleanSheetStats = new Map();
  const increment = (stats, name, amount = 1) => {
    const normalizedName = String(name || "").trim();
    if (normalizedName && amount > 0)
      stats.set(normalizedName, (stats.get(normalizedName) || 0) + amount);
  };
  for (const event of state.events) {
    for (const match of eventMatchResults(event)) {
      for (const goal of Array.isArray(match.goals) ? match.goals : []) {
        increment(goalStats, goal?.scorer);
        increment(assistStats, goal?.assist);
      }
      const goalkeepers = Array.isArray(match.goalkeepers) ? match.goalkeepers : [];
      const defenders = Array.isArray(match.defenders) ? match.defenders : [];
      for (const goalkeeper of goalkeepers) {
        increment(saveStats, goalkeeper?.name, Math.max(0, Math.floor(Number(goalkeeper?.saves) || 0)));
      }
      if (Number(match.away) === 0) {
        const cleanSheetPlayers = new Set([
          ...goalkeepers.map((goalkeeper) => String(goalkeeper?.name || "").trim()),
          ...defenders.map((defender) => String(typeof defender === "string" ? defender : defender?.name || "").trim()),
        ].filter(Boolean));
        for (const name of cleanSheetPlayers) increment(cleanSheetStats, name);
      }
    }
  }
  const ranking = (stats) => [...stats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  const rankRows = (rows, unit) => rows.length
    ? `<ol class="record-ranking">${rows.map(([name, count], index) => `<li><span class="record-rank">${index + 1}</span><strong>${esc(name)}</strong><b>${count}<small>${unit}</small></b></li>`).join("")}</ol>`
    : '<div class="record-empty">記録されたデータはまだありません。</div>';
  const pastEvents = state.events
    .filter((event) => dayDiff(event.date) < 0)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const attendanceEvents = pastEvents.filter((event) => event.players.length > 0);
  const attendance = new Map();
  for (const event of attendanceEvents) {
    for (const person of event.players) {
      const name = String(person.name || "").trim();
      if (!name) continue;
      attendance.set(name, (attendance.get(name) || 0) + 1);
    }
  }
  const attendanceRows = [...attendance.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  const consecutiveEvents = (name) => {
    let count = 0;
    for (const event of attendanceEvents) {
      if (!event.players.some((person) => person.name === name)) break;
      count += 1;
    }
    return count;
  };
  const attendanceMarkup = attendanceRows.length
    ? `<p class="records-note">過去のイベントのうち、参加メンバーが登録されている${attendanceEvents.length}件を集計。参加者リストに登録された回数・割合です。</p><ol class="record-ranking attendance-ranking">${attendanceRows.map(([name, count], index) => `<li><span class="record-rank">${index + 1}</span><strong>${esc(name)}</strong><span class="attendance-count">${count} / ${attendanceEvents.length}回 · 連続${consecutiveEvents(name)}回</span><b>${Math.round((count / attendanceEvents.length) * 100)}<small>%</small></b></li>`).join("")}</ol>`
    : '<div class="record-empty">参加メンバーが登録された過去イベントはまだありません。</div>';
  const tournamentEvents = pastEvents.filter((event) => event.type === "大会");
  const recaps = tournamentEvents.length
    ? `<div class="recap-grid">${tournamentEvents.map((event) => {
        const matches = eventMatchResults(event);
        const votes = Array.isArray(event.mvpVotes) ? event.mvpVotes : [];
        const totals = new Map();
        for (const vote of votes) {
          if (vote?.candidate) totals.set(vote.candidate, (totals.get(vote.candidate) || 0) + 1);
        }
        const voteTally = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
        const scores = matches.length
          ? `<div class="recap-scores">${matches.map((match, index) => `<div><span>第${index + 1}試合 · ${esc(match.opponent || "対戦相手")}</span><strong>${Number(match.home) || 0} – ${Number(match.away) || 0}</strong></div>`).join("")}</div>`
          : '<p class="record-empty compact">試合結果は未登録です。</p>';
        const votesMarkup = voteTally.length
          ? `<ol class="mvp-tally">${voteTally.map(([name, count]) => `<li><span>${esc(name)}</span><b>${count}票</b></li>`).join("")}</ol>`
          : '<p class="record-empty compact">まだ投票はありません。</p>';
        const myMemberId = currentMemberId();
        const hasVoted = votes.some(
          (vote) =>
            (myMemberId && vote.voterId === myMemberId) ||
            vote.voter === state.currentUser,
        );
        const canVote = event.players.length > 0 && !(SHARED_MODE && guestMode);
        return `<article class="panel recap-card"><div class="recap-card-head"><div><span class="eyebrow">大会の振り返り</span><h3>${esc(event.title)}</h3><p>${fmtDate(event.date, { year: "numeric", month: "long", day: "numeric" })} · ${esc(event.venue)}</p></div><button class="btn btn-light btn-sm" data-open="${esc(event.id)}">詳細</button></div><div class="recap-section"><h4>試合結果 <span>${matches.length}試合</span></h4>${scores}</div><div class="recap-section"><div class="mvp-section-heading"><h4>MVP投票 <span>${votes.length}票</span></h4><button class="btn btn-primary btn-sm" data-action="mvp-vote" data-id="${esc(event.id)}" ${canVote ? "" : "disabled"}>${SHARED_MODE && guestMode ? "メンバー限定" : hasVoted ? "投票・変更" : "投票する"}</button></div>${votesMarkup}</div></article>`;
      }).join("")}</div>`
    : '<div class="record-empty">過去の大会が開催されると、振り返りカードがここに表示されます。</div>';
  el.innerHTML = `${heading("CLUB STATS", "チーム記録", "ゴールの記録、参加メンバー、大会の思い出をまとめてチェック。")}
    <section class="records-section"><div class="records-section-title"><div><span class="eyebrow">PLAYER LEADERS</span><h2>得点・アシストランキング</h2><p>大会ごとの複数試合結果から集計</p></div></div><div class="leaderboard-grid"><article class="panel leaderboard-card"><h3>⚽ 得点ランキング</h3>${rankRows(ranking(goalStats), "点")}</article><article class="panel leaderboard-card"><h3>↗ アシストランキング</h3>${rankRows(ranking(assistStats), "回")}</article></div></section>
    <section class="records-section"><div class="records-section-title"><div><span class="eyebrow">DEFENSIVE LEADERS</span><h2>キーパー・守備ランキング</h2><p>各試合のセーブ数と、相手を無失点に抑えた選手を集計</p></div></div><div class="leaderboard-grid"><article class="panel leaderboard-card"><h3>🧤 セーブ数ランキング</h3>${rankRows(ranking(saveStats), "セーブ")}</article><article class="panel leaderboard-card"><h3>🛡 クリーンシートランキング</h3><p class="leaderboard-note">無失点の試合で記録されたキーパー・ディフェンダーに各1試合を加算</p>${rankRows(ranking(cleanSheetStats), "試合")}</article></div></section>
    <section class="records-section"><div class="records-section-title"><div><span class="eyebrow">ATTENDANCE</span><h2>参加回数・参加率</h2><p>開催終了イベントの参加メンバー記録から集計</p></div></div><div class="panel attendance-panel">${attendanceMarkup}</div></section>
    <section class="records-section"><div class="records-section-title"><div><span class="eyebrow">TOURNAMENT RECAP</span><h2>大会の振り返り・MVP投票</h2><p>大会ごとのスコアを見返し、メンバーでMVPを選ぼう</p></div></div>${recaps}</section>`;
}
function renderTournaments() {
  const el = $("#view-tournaments");
  if (!el) return;
  const list = state.events.filter(
    (e) =>
      e.type === "大会" &&
      dayDiff(e.date) >= 0 &&
      `${e.title} ${e.venue} ${e.description}`
        .toLowerCase()
        .includes(tournamentSearch.toLowerCase()),
  );
  const listMarkup = list.length
    ? `<div class="event-grid">${list.map(card).join("")}</div>`
    : `<div class="empty-state"><div class="empty-icon">⌕</div><strong>大会はまだありません</strong><p>大会URLを貼り付けて登録できます</p></div>`;
  const existingList = $("#tournamentList");
  const existingCount = $("#tournamentCount");
  if (existingList && existingCount && $("#tournamentSearch")) {
    existingCount.textContent = `${list.length}件`;
    existingList.innerHTML = listMarkup;
    return;
  }
  el.innerHTML =
    heading("大会情報", "大会を探す", "公式大会を検索・登録", "") +
    `<section class="panel import-panel"><div class="import-head"><div class="import-icon">↙</div><div><div class="eyebrow">URLから登録</div><h2 class="panel-title">大会URLを貼り付け</h2><p class="panel-subtitle">日時・会場・参加費を自動入力</p></div></div><form id="urlImportForm" class="import-form"><input class="form-input" id="tournamentUrl" type="url" required placeholder="https://… 大会詳細ページ" autocomplete="url"><button class="btn btn-primary" id="urlImportButton" type="submit">読み込む</button></form><div class="import-message" id="importMessage">内容を確認してからチーム予定に登録します。</div><div class="import-supported"><span>対応:</span><b>Fチャンネル</b><b>LaBOLA</b><small>大会詳細ページのURL</small></div></section><section class="tournament-sources"><h2>大会を検索 <small>公式サイト</small></h2><div class="source-list"><a class="source-link" target="_blank" rel="noopener noreferrer" href="https://www.f-channel.net/search/%E3%82%BD%E3%82%B5%E3%82%A4%E3%83%81/"><span class="source-logo fchannel-logo">F</span><span><strong>Fチャンネル</strong><small>ソサイチ大会一覧</small></span><span class="external">↗</span></a><a class="source-link" target="_blank" rel="noopener noreferrer" href="https://yoyaku.labola.jp/event/kind-tournament/category-society/"><span class="source-logo labola-logo">L</span><span><strong>LaBOLA</strong><small>ソサイチ大会一覧</small></span><span class="external">↗</span></a></div></section><div class="section-row tournament-list-head"><h2>開催予定の大会 <span class="muted" id="tournamentCount">${list.length}件</span></h2><input class="search-input" id="tournamentSearch" placeholder="大会名・会場を検索" value="${esc(tournamentSearch)}"></div><div id="tournamentList">${listMarkup}</div>`;
  $("#tournamentSearch").oninput = (e) => {
    tournamentSearch = e.target.value;
    renderTournaments();
  };
  $("#urlImportForm").onsubmit = async (event) => {
    event.preventDefault();
    const url = $("#tournamentUrl").value.trim();
    const button = $("#urlImportButton"),
      message = $("#importMessage");
    button.disabled = true;
    button.textContent = "取得中…";
    message.className = "import-message";
    message.textContent = "大会情報を読み込んでいます。";
    try {
      await previewTournamentImport(url);
    } catch (error) {
      message.className = "import-message error";
      message.textContent = error.message || "読み込みに失敗しました。";
    } finally {
      const current = $("#urlImportButton");
      if (current) {
        current.disabled = false;
        current.textContent = "読み込む";
      }
    }
  };
}
function canonicalizeUrl(value) {
  try {
    const u = new URL(value);
    u.hash = "";
    u.search = "";
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    return u.href;
  } catch {
    return value;
  }
}
async function previewTournamentImport(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("大会詳細ページのURLを確認してください。");
  }
  if (
    url.protocol !== "https:" ||
    !["www.f-channel.net", "yoyaku.labola.jp"].includes(url.hostname)
  ) {
    throw new Error(
      "現在はLaBOLA／FチャンネルのHTTPS大会詳細リンクに対応しています。",
    );
  }
  const duplicate = state.events.find(
    (e) => e.source && canonicalizeUrl(e.source) === canonicalizeUrl(url.href),
  );
  if (duplicate) {
    closeModal();
    notify("この大会は登録済みです。登録済み情報を表示します。");
    openDetail(duplicate.id);
    return;
  }
  let response, payload;
  try {
    response = await fetch("/api/import-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.href }),
    });
    payload = await response.json();
  } catch {
    throw new Error(
      "URL取り込みAPIに接続できません。Vercel Functionsを含むデプロイ環境でお試しください。",
    );
  }
  if (!response.ok)
    throw new Error(
      payload.error || "大会ページから情報を読み込めませんでした。",
    );
  const t = payload.tournament;
  if (!t || !t.startsAt)
    throw new Error("ページから大会情報を読み取れませんでした。");
  showTournamentPreview(t);
}
function showTournamentPreview(t) {
  const date = new Date(t.startsAt);
  const status = t.sourceStatus || "要確認";
  const items = [
    ["大会名", t.title],
    [
      "開催日時",
      `${fmtDate(t.startsAt, { year: "numeric", month: "long", day: "numeric", weekday: "short" })} ${fmtTime(t.startsAt)}${t.endsAt ? `〜${fmtTime(t.endsAt)}` : ""}`,
    ],
    ["会場", [t.venue, t.address].filter(Boolean).join(" ・ ") || "未取得"],
    [
      "参加費",
      t.fee == null ? "未取得" : `¥${yen(t.fee)} / ${t.feeUnit || "チーム"}`,
    ],
    ["公式受付状況", status],
    [
      "情報取得日時",
      fmtDate(t.fetchedAt, {
        year: "numeric",
        month: "numeric",
        day: "numeric",
      }) +
        " " +
        fmtTime(t.fetchedAt),
    ],
  ];
  const body = `<div class="preview-banner"><span class="tag ${/受付終了|満席/.test(status) ? "tag-closed" : /残り/.test(status) ? "tag-wait" : "tag-open"}">${esc(status)}</span><p>取得した大会情報を確認してください。保存後も大会サイトへの申込は別途必要です。</p></div><div class="preview-facts">${items.map(([label, value]) => `<div class="preview-fact"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}</div>${t.description ? `<div class="preview-description"><strong>ページの説明</strong><p>${esc(t.description)}</p></div>` : ""}<a class="web-link" href="${esc(t.sourceUrl)}" target="_blank" rel="noopener">公式ページを開く ↗</a><p class="small-note" style="margin-top:12px">チーム内の仮設定：定員12人・最低開催人数8人。登録後に編集できます。</p>`;
  openModal(
    "大会情報を確認",
    "この内容でチームのイベントに追加します。",
    body,
    `<button class="btn btn-light" data-close>戻る</button><button class="btn btn-primary" id="confirmTournamentImport">イベントに登録</button>`,
  );
  $("#confirmTournamentImport").onclick = () => {
    if (
      state.events.some(
        (e) =>
          e.source &&
          canonicalizeUrl(e.source) === canonicalizeUrl(t.sourceUrl),
      )
    ) {
      closeModal();
      notify("この大会はすでに登録されています");
      return;
    }
    const e = {
      id: "import-" + Date.now(),
      title: t.title,
      type: "大会",
      date: new Date(t.startsAt).toISOString(),
      venue: t.venue || "会場未取得",
      address: t.address || "",
      capacity: 12,
      min: 8,
      fee:
        t.fee !== null && t.fee !== undefined && Number.isFinite(Number(t.fee))
          ? Number(t.fee)
          : 0,
      feeUnit: t.feeUnit || "チーム",
      organizer: state.currentUser,
      description: [
        t.description || "",
        `公式サイトの受付状況（${fmtDate(t.fetchedAt, { year: "numeric", month: "numeric", day: "numeric" })}取得）：${status}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      overview: inferTournamentOverview(t.description || ""),
      source: t.sourceUrl,
      sourceStatus: status,
      sourceProvider: t.provider,
      sourceId: t.sourceId,
      sourceFetchedAt: t.fetchedAt,
      sourceSnapshot: {
        provider: String(t.provider || ""),
        sourceId: String(t.sourceId || ""),
        title: String(t.title || ""),
        startsAt: new Date(t.startsAt).toISOString(),
        endsAt: t.endsAt && !Number.isNaN(Date.parse(t.endsAt)) ? new Date(t.endsAt).toISOString() : "",
        venue: String(t.venue || ""),
        address: String(t.address || ""),
        fee: t.fee == null ? null : Number(t.fee),
        feeUnit: String(t.feeUnit || "チーム"),
        sourceStatus: status,
        description: String(t.description || "").slice(0, 5000),
        fetchedAt: String(t.fetchedAt || new Date().toISOString()),
        sourceUrl: String(t.sourceUrl || ""),
      },
      players: [],
      waitlist: [],
      result: null,
      expenses: [],
    };
    syncParticipationFee(e);
    state.events.push(e);
    if (!persist()) {
      state.events.pop();
      return;
    }
    closeModal();
    go("events");
    openDetail(e.id);
    notify("大会情報をイベントに取り込みました");
  };
}
let venueMapInstance = null;
let venueMapScriptPromise = null;
let venueAutoLookupDone = false;
function registeredTournamentVenues() {
  return state.events.filter(
    (event) => event.type === "大会",
  );
}
function validVenueCoordinates(event) {
  const latitude = Number(event.latitude);
  const longitude = Number(event.longitude);
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= 20 &&
    latitude <= 46 &&
    longitude >= 122 &&
    longitude <= 154
  );
}
function ensureLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (venueMapScriptPromise) return venueMapScriptPromise;
  venueMapScriptPromise = new Promise((resolve, reject) => {
    if (!document.querySelector("link[data-leaflet]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      link.integrity = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
      link.crossOrigin = "anonymous";
      link.dataset.leaflet = "";
      document.head.append(link);
    }
    const script = document.createElement("script");
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
    script.crossOrigin = "anonymous";
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => {
      venueMapScriptPromise = null;
      script.remove();
      reject(new Error("地図を読み込めませんでした。"));
    };
    document.head.append(script);
  });
  return venueMapScriptPromise;
}
function renderVenueMap() {
  const el = $("#view-map");
  if (!el) return;
  if (venueMapInstance) {
    venueMapInstance.remove();
    venueMapInstance = null;
  }
  const events = registeredTournamentVenues();
  const markers = events.filter(validVenueCoordinates);
  el.innerHTML = heading("大会会場", "登録済み大会の会場", "チームに登録された大会すべてを地図に記録します。") +
    `<section class="panel venue-map-panel"><div class="venue-map-summary"><strong>${markers.length}<small> / ${events.length}会場を地図に表示</small></strong><button class="btn btn-primary" id="venueMapLocate" ${markers.length < events.length ? "" : "disabled"}>会場の位置を取得</button></div><div id="venueMapCanvas" class="venue-map-canvas" role="region" aria-label="登録済み大会の会場地図"></div><p class="venue-map-attribution">地図データ © OpenStreetMap contributors</p>${events.length ? `<div class="venue-map-list">${events.map((event) => `<article class="venue-map-row"><span class="venue-map-pin">⌖</span><div><strong>${esc(event.title)}</strong><p>${esc(event.venue)}${event.address ? ` · ${esc(event.address)}` : ""}</p><small>${esc(fmtDate(event.date, { year: "numeric", month: "long", day: "numeric" }))} · ${validVenueCoordinates(event) ? "地図に表示中" : event.locationError ? `位置検索に失敗：${esc(event.locationError)}` : "位置を確認中"}</small></div><button type="button" class="btn btn-light btn-sm" data-open="${esc(event.id)}">詳細</button></article>`).join("")}</div>` : `<div class="empty-state"><div class="empty-icon">⌖</div><strong>登録済みの大会はまだありません</strong><p>大会を登録すると、参加状況にかかわらず会場を地図に記録できます。</p></div>`}</section>`;
  const locateButton = $("#venueMapLocate");
  if (locateButton) locateButton.onclick = () => locateTournamentVenues(events);
  if (activeView === "map") {
    drawVenueMap(markers);
    if (!venueAutoLookupDone) {
      venueAutoLookupDone = true;
      const pending = events.filter((event) => !validVenueCoordinates(event)).slice(0, 9);
      if (pending.length && typeof fetch === "function")
        void locateTournamentVenues(pending);
    }
  }
}
async function locateTournamentVenues(events) {
  const button = $("#venueMapLocate");
  if (!button || !events.length) return;
  button.disabled = true;
  button.textContent = "位置を確認中…";
  if (venueMapInstance) {
    venueMapInstance.remove();
    venueMapInstance = null;
  }
  const canvas = $("#venueMapCanvas");
  if (canvas) canvas.innerHTML = '<div class="venue-map-empty">住所から会場の位置を確認しています…</div>';
  const unresolved = events.filter((event) => !validVenueCoordinates(event));
  const batch = [
    ...unresolved.filter((event) => !event.locationError),
    ...unresolved.filter((event) => event.locationError),
  ].slice(0, 9);
  try {
    if (batch.length) {
      const response = await fetch("/api/venue-geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ venues: batch.map((event) => ({ id: event.id, address: event.address, venue: event.venue })) }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "会場の位置を取得できませんでした。");
      const byId = new Map((payload.results || []).map((result) => [result.id, result]));
      for (const event of batch) {
        const result = byId.get(event.id);
        if (result && validVenueCoordinates(result)) {
          event.latitude = Number(result.latitude);
          event.longitude = Number(result.longitude);
          event.locationLabel = String(result.label || event.venue).slice(0, 160);
          event.locationProvider = String(result.provider || "OpenStreetMap");
          delete event.locationError;
        } else event.locationError = String(result?.error || "位置を特定できませんでした。");
      }
    }
    if (unresolved.length) persist();
    renderVenueMap();
    const failed = events.filter((event) => event.locationError && !validVenueCoordinates(event)).length;
    notify(failed ? `${failed}会場の位置を特定できませんでした。住所を確認してください。` : "大会会場を地図に記録しました");
  } catch (error) {
    renderVenueMap();
    notify(error.message || "会場の位置を取得できませんでした。");
  } finally {
    const current = $("#venueMapLocate");
    if (current) {
      const stillUnresolved = registeredTournamentVenues().some(
        (event) => !validVenueCoordinates(event),
      );
      current.disabled = !stillUnresolved;
      current.textContent = "会場の位置を取得";
    }
  }
}
async function drawVenueMap(events) {
  const canvas = $("#venueMapCanvas");
  if (!canvas) return;
  if (!events.length) {
    const tournaments = registeredTournamentVenues();
    const failed = tournaments.some(
      (event) => event.locationError && !validVenueCoordinates(event),
    );
    const message = !tournaments.length
      ? "登録済みの大会がありません。"
      : failed
        ? "会場位置を取得できませんでした。住所・会場名を確認して再検索してください。"
        : "住所から会場の位置を確認しています…";
    canvas.innerHTML = `<div class="venue-map-empty">${message}</div>`;
    return;
  }
  try {
    const L = await ensureLeaflet();
    if (!canvas.isConnected) return;
    if (!venueMapInstance) {
      venueMapInstance = L.map(canvas, { scrollWheelZoom: false }).setView([35.68, 139.7], 8);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(venueMapInstance);
      venueMapInstance._mfcMarkers = L.featureGroup().addTo(venueMapInstance);
    }
    venueMapInstance._mfcMarkers.clearLayers();
    for (const event of events) {
      L.marker([Number(event.latitude), Number(event.longitude)])
        .bindPopup(`<strong>${esc(event.venue)}</strong>`)
        .addTo(venueMapInstance._mfcMarkers);
    }
    if (events.length === 1) venueMapInstance.setView([Number(events[0].latitude), Number(events[0].longitude)], 13);
    else venueMapInstance.fitBounds(venueMapInstance._mfcMarkers.getBounds().pad(0.15));
    setTimeout(() => venueMapInstance?.invalidateSize(), 0);
  } catch {
    canvas.innerHTML = '<div class="venue-map-empty">地図を読み込めませんでした。会場一覧から住所を確認できます。</div>';
  }
}

function moneyForEvent(e) {
  const total = e.expenses.reduce((sum, x) => sum + (Number(x.amount) || 0), 0),
    players = e.players.length,
    each = players ? Math.ceil(total / players) : 0;
  return { total, players, each };
}
function renderSettlement() {
  const el = $("#view-settlement");
  if (!el) return;
  if (SHARED_MODE && guestMode) {
    el.innerHTML =
      heading(
        "メンバー専用",
        "自分の支払い",
        "個人の支払い情報はメンバーアカウントで確認できます。",
      ) +
      '<section class="panel member-only-summary"><strong>メンバーとしてログインしてください</strong><p>ゲストでもイベントの閲覧・作成・編集・参加登録はできます。支払い状況は本人だけが確認・更新できます。</p><button class="btn btn-primary" id="settlementMemberLogin">メンバーログイン</button></section>';
    $("#settlementMemberLogin").onclick = openAccountPanel;
    return;
  }
  if (SHARED_MODE) {
    const memberId = currentMemberId();
    const myEvents = state.events
      .map((event) => ({
        event,
        person: event.players.find((player) => player.userId === memberId),
      }))
      .filter(({ person }) => person);
    const outstanding = myEvents.reduce(
      (sum, { event, person }) =>
        sum + (person.paid ? 0 : moneyForEvent(event).each),
      0,
    );
    const paidTotal = myEvents.reduce(
      (sum, { event, person }) =>
        sum + (person.paid ? moneyForEvent(event).each : 0),
      0,
    );
    el.innerHTML =
      heading(
        "メンバー専用",
        "自分の支払い",
        "自分が参加登録したイベントの支払い状況です。",
      ) +
      `<section class="finance-summary" aria-label="自分の支払い"><article class="finance-total"><span>支払済みの目安</span><strong>¥${yen(paidTotal)}</strong><small>${myEvents.filter(({ person }) => person.paid).length}件</small></article><article class="finance-total is-due"><span>未払いの目安</span><strong>¥${yen(outstanding)}</strong><small>${myEvents.filter(({ person }) => !person.paid).length}件</small></article></section><section class="panel finance-list-panel"><div class="panel-head finance-list-head"><div><h2 class="panel-title">参加イベント</h2><div class="panel-subtitle">支払い状況は自分の登録分のみ表示</div></div><span class="finance-count">${myEvents.length}</span></div>${myEvents.length ? `<div class="finance-list">${myEvents.map(({ event, person }) => `<button class="finance-row" data-open="${esc(event.id)}"><span class="finance-row-main"><strong>${esc(event.title)}</strong><small>${fmtDate(event.date, { month: "numeric", day: "numeric" })}</small></span><span class="finance-row-amount"><strong>¥${yen(moneyForEvent(event).each)}</strong><small>${person.paid ? "支払済み" : "未払い"}</small></span><span class="finance-row-arrow" aria-hidden="true">↗</span></button>`).join("")}</div>` : '<div class="finance-empty"><strong>自分の参加登録はまだありません</strong><p>イベント詳細から参加登録してください。</p></div>'}</section>`;
    return;
  }
  const events = state.events
    .filter((event) => event.expenses.length)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const total = events.reduce(
    (sum, event) => sum + moneyForEvent(event).total,
    0,
  );
  const outstanding = events.reduce(
    (sum, event) =>
      sum +
      event.players.filter((person) => !person.paid).length *
        moneyForEvent(event).each,
    0,
  );
  const unpaidPeople = events.reduce(
    (sum, event) => sum + event.players.filter((person) => !person.paid).length,
    0,
  );

  el.innerHTML =
    heading(
      "チーム会計",
      "会計・精算",
      "立替額と支払い状況をまとめて確認。",
      `<button class="btn btn-primary" data-go="events">イベントを開く <span aria-hidden="true">→</span></button>`,
    ) +
    `<section class="finance-summary" aria-label="精算サマリー">
      <article class="finance-total"><span>立替経費</span><strong>¥${yen(total)}</strong><small>${events.length}イベント</small></article>
      <article class="finance-total is-due"><span>未精算の目安</span><strong>¥${yen(outstanding)}</strong><small>${unpaidPeople}人分</small></article>
    </section>
    <section class="panel finance-list-panel">
      <div class="panel-head finance-list-head"><div><h2 class="panel-title">イベント別</h2><div class="panel-subtitle">イベントを開いて支払いを更新</div></div><span class="finance-count">${events.length}</span></div>
      ${
        events.length
          ? `<div class="finance-list">${events
              .map((event) => {
                const money = moneyForEvent(event);
                const unpaid = event.players.filter(
                  (person) => !person.paid,
                ).length;
                const payers = [
                  ...new Set(
                    event.expenses
                      .map((expense) => expense.payer)
                      .filter(Boolean),
                  ),
                ];
                return `<button class="finance-row" data-open="${esc(event.id)}">
          <span class="finance-row-main"><strong>${esc(event.title)}</strong><small>${fmtDate(event.date, { month: "numeric", day: "numeric" })}${payers.length ? ` · 立替 ${esc(payers.join("・"))}` : ""}</small></span>
          <span class="finance-row-amount"><strong>¥${yen(money.total)}</strong><small>${unpaid ? `未精算 ${unpaid}人` : "精算済み"}</small></span>
          <span class="finance-row-arrow" aria-hidden="true">↗</span>
        </button>`;
              })
              .join(
                "",
              )}</div><p class="finance-footnote">未精算額は参加者で均等割りした目安です。</p>`
          : `<div class="finance-empty"><span aria-hidden="true">￥</span><strong>経費はまだありません</strong><p>イベントを開いてコート代や参加費を登録できます。</p><button class="btn btn-light btn-sm" data-go="events">イベントを見る</button></div>`
      }
    </section>`;
}

let modalReturnFocus = null;
function openModal(title, subtitle, body, foot, modalClass = "") {
  modalReturnFocus = document.activeElement;
  $("#modalRoot").innerHTML =
    `<div class="modal-backdrop" id="modalBackdrop"><div class="modal ${modalClass}" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-head"><div><h2 id="modalTitle">${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ""}</div><button class="modal-close" data-close aria-label="閉じる">×</button></div><div class="modal-body">${body}</div><div class="modal-foot">${foot}</div></div></div>`;
  $("#modalBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop" || e.target.closest("[data-close]"))
      closeModal();
  });
  document.addEventListener("keydown", escModal);
  const modal = $("#modalRoot .modal");
  (
    modal.querySelector("input:not([type=hidden]), select, textarea") ||
    modal.querySelector("button, a[href], [tabindex]:not([tabindex='-1'])")
  )?.focus();
}
function escModal(e) {
  if (e.key === "Escape") {
    closeModal();
    return;
  }
  if (e.key !== "Tab") return;
  const focusable = $$(
    "#modalRoot .modal a[href], #modalRoot .modal button:not([disabled]), #modalRoot .modal input:not([disabled]), #modalRoot .modal select:not([disabled]), #modalRoot .modal textarea:not([disabled]), #modalRoot .modal [tabindex]:not([tabindex='-1'])",
  );
  if (!focusable.length) return;
  const first = focusable[0],
    last = focusable.at(-1);
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
function closeModal() {
  document.removeEventListener("keydown", escModal);
  $("#modalRoot").innerHTML = "";
  if (modalReturnFocus?.isConnected) modalReturnFocus.focus();
  modalReturnFocus = null;
}
function bindEventFormValidation(form) {
  const minInput = form.elements.min;
  const capacityInput = form.elements.capacity;
  const sourceInput = form.elements.source;
  const checkCapacity = () => {
    const invalid = Number(minInput.value) > Number(capacityInput.value);
    const message = invalid ? "最低人数は最大参加人数以下にしてください。" : "";
    minInput.setCustomValidity(message);
    capacityInput.setCustomValidity(message);
    minInput.max = capacityInput.value;
  };
  minInput.addEventListener("input", checkCapacity);
  capacityInput.addEventListener("input", checkCapacity);
  sourceInput.addEventListener("input", () =>
    sourceInput.setCustomValidity(""),
  );
  checkCapacity();
}
function validateEventSource(form) {
  const input = form.elements.source;
  if (!input.value.trim() || safeHttpsUrl(input.value)) {
    input.setCustomValidity("");
    return true;
  }
  input.setCustomValidity("出典URLはHTTPSのリンクを入力してください。");
  input.reportValidity();
  return false;
}
function tournamentOverviewForm(type, overview = {}) {
  if (type !== "大会")
    return '<p class="practice-form-note">練習会のメニューや持ち物は、下のメモ欄にまとめて記録できます。</p>';
  const prizeOptions = [
    ["", "未設定"],
    ["なし", "なし"],
    ["優勝賞品", "優勝賞品"],
    ["ミニゲーム賞品", "ミニゲーム賞品"],
    ["優勝・ミニゲーム賞品", "優勝・ミニゲーム賞品"],
    ["その他", "その他"],
  ];
  const prize = prizeOptions
    .map(
      ([value, label]) =>
        `<option value="${value}" ${overview.prize === value ? "selected" : ""}>${label}</option>`,
    )
    .join("");
  return `<section class="tournament-overview-form"><div class="overview-form-heading"><strong>大会概要</strong><span>分かる項目だけでOK</span></div><div class="overview-form-grid"><label>何人制<input class="form-input" type="number" min="1" max="30" name="overviewPlayersPerSide" value="${esc(overview.playersPerSide || "")}" placeholder="例：8"></label><label>試合形式<input class="form-input" name="overviewMatchFormat" maxlength="60" value="${esc(overview.matchFormat || "")}" placeholder="7分ハーフ / 12分1本"></label><label>試合数・本数<input class="form-input" name="overviewMatchCount" maxlength="40" value="${esc(overview.matchCount || "")}" placeholder="4〜5試合保証"></label><label>賞品<select class="form-select" name="overviewPrize">${prize}</select></label><label>スパイク<select class="form-select" name="overviewSpikes"><option value="" ${!overview.spikes ? "selected" : ""}>未設定</option><option value="使用可" ${overview.spikes === "使用可" ? "selected" : ""}>使用可</option><option value="使用不可" ${overview.spikes === "使用不可" ? "selected" : ""}>使用不可</option><option value="要確認" ${overview.spikes === "要確認" ? "selected" : ""}>要確認</option></select></label><label class="overview-form-full">賞品メモ<input class="form-input" name="overviewPrizeDetails" maxlength="80" value="${esc(overview.prizeDetails || "")}" placeholder="例：優勝チームにボール"></label></div></section>`;
}
function overviewFromForm(data) {
  if (data.type !== "大会") return {};
  return {
    playersPerSide: String(data.overviewPlayersPerSide || ""),
    matchFormat: String(data.overviewMatchFormat || "").trim(),
    matchCount: String(data.overviewMatchCount || "").trim(),
    prize: String(data.overviewPrize || ""),
    prizeDetails: String(data.overviewPrizeDetails || "").trim(),
    spikes: String(data.overviewSpikes || ""),
  };
}
function createEvent(prefill = {}, options = {}) {
  const isEdit = Boolean(options.isEdit);
  const dateDefault = new Date(Date.now() + 86400000 * 7);
  const defaultDate = tokyoDateInput(dateDefault);
  const date = prefill.date
    ? tokyoDateInput(prefill.date)
    : `${defaultDate.slice(0, 10)}T19:00`;
  const type = prefill.type || "練習会";
  openModal(
    isEdit
      ? "イベント情報を編集"
      : prefill.type === "大会"
        ? "大会を登録"
        : prefill.type === "練習会"
          ? "練習会を作成"
          : "イベントを作成",
    "募集に必要な情報を入力してください。",
    `<form id="eventForm"><div class="form-grid"><div class="form-field full"><label>イベント名 <em>必須</em></label><input class="form-input" name="title" required maxlength="80" placeholder="例：土曜ソサイチ練習会" value="${esc(prefill.title || "")}"></div><div class="form-field"><label>種別</label><select class="form-select" name="type"><option ${type === "練習会" ? "selected" : ""}>練習会</option><option ${type === "大会" ? "selected" : ""}>大会</option><option ${type === "交流会" ? "selected" : ""}>交流会</option></select></div><div class="form-field"><label>開催日時 <em>必須</em></label><input class="form-input" type="datetime-local" name="date" required value="${date}"></div><div class="form-field full"><label>会場名 <em>必須</em></label><input class="form-input" name="venue" required placeholder="例：フロンタウン生田" value="${esc(prefill.venue || "")}"></div><div class="form-field full"><label>会場住所</label><input class="form-input" name="address" placeholder="住所（ルートの確認に使用）" value="${esc(prefill.address || "")}"></div><div class="form-field"><label>最低開催人数</label><input class="form-input" type="number" name="min" min="1" value="${prefill.min || 8}"></div><div class="form-field"><label>最大参加人数</label><input class="form-input" type="number" name="capacity" min="1" value="${prefill.capacity || 12}" required></div><div class="form-field"><label>参加費</label><input class="form-input" type="number" name="fee" min="0" value="${prefill.fee || 0}"></div><div class="form-field"><label>参加費の単位</label><select class="form-select" name="feeUnit"><option value="人" ${(prefill.feeUnit || "人") === "人" ? "selected" : ""}>1人あたり</option><option value="チーム" ${prefill.feeUnit === "チーム" ? "selected" : ""}>1チームあたり</option></select></div><div class="form-field full" id="eventOverviewFields"></div><div class="form-field full"><label>大会ページURL（任意）</label><input class="form-input" name="source" type="url" placeholder="https://..." value="${esc(prefill.source || "")}"></div><div class="form-field full"><label>メモ（練習内容・補足）</label><textarea class="form-textarea" name="description" placeholder="集合時間、持ち物など">${esc(prefill.description || "")}</textarea></div></div></form>`,
    `<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="saveEvent">${isEdit ? "変更を保存" : "作成して募集を開始"}</button>`,
  );
  const form = $("#eventForm");
  bindEventFormValidation(form);
  let currentOverview = { ...(prefill.overview || {}) };
  const updateOverviewFields = () => {
    const selectedType = form.elements.type.value;
    if (form.elements.overviewPlayersPerSide) {
      currentOverview = {
        playersPerSide: form.elements.overviewPlayersPerSide.value,
        matchFormat: form.elements.overviewMatchFormat.value,
        matchCount: form.elements.overviewMatchCount.value,
        prize: form.elements.overviewPrize.value,
        prizeDetails: form.elements.overviewPrizeDetails.value,
        spikes: form.elements.overviewSpikes.value,
      };
    }
    $("#eventOverviewFields").innerHTML = tournamentOverviewForm(
      selectedType,
      currentOverview,
    );
    if (!isEdit) {
      $("#saveEvent").textContent =
        selectedType === "大会"
          ? "大会を登録して募集"
          : selectedType === "練習会"
            ? "練習会を作成"
            : "作成して募集を開始";
    }
  };
  form.elements.type.addEventListener("change", updateOverviewFields);
  updateOverviewFields();
  $("#saveEvent").onclick = () => {
    if (!validateEventSource(form) || !form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form));
    const capacity = Math.max(1, Math.floor(+d.capacity) || 1);
    const min = Math.min(capacity, Math.max(1, Math.floor(+d.min) || 1));
    const e = {
      id: "e" + Date.now(),
      title: d.title.trim(),
      type: d.type,
      date: toJstISOString(d.date),
      venue: d.venue.trim(),
      address: d.address.trim(),
      capacity,
      min,
      fee: Math.max(0, +d.fee || 0),
      feeUnit: d.feeUnit || "人",
      organizer: state.currentUser,
      description: d.description.trim(),
      overview: overviewFromForm(d),
      source: safeHttpsUrl(d.source) || "",
      players: [],
      waitlist: [],
      result: null,
      expenses: [],
    };
    syncParticipationFee(e);
    state.events.push(e);
    if (!persist()) {
      state.events.pop();
      return;
    }
    closeModal();
    go("events");
    notify("イベントを作成しました。メンバーを募集できます！");
  };
}
function openMemberModal(e, queued = false, allowPastRosterEdit = false) {
  const eligibleMembers = registeredMembers.filter(
    (member) =>
      member.id &&
      member.name &&
      ![...e.players, ...e.waitlist].some(
        (person) => person.userId && person.userId === member.id,
      ),
  );
  const currentMemberId =
    SHARED_MODE && !guestMode
      ? String(window.MFCShared.getSession()?.user?.id || "")
      : "";
  const choices = eligibleMembers.length
    ? `<div class="member-picker-label">登録済みチームメンバー <small>選んでまとめて追加</small></div><div class="member-picker">${eligibleMembers.map((member) => `<label class="member-pick"><input type="checkbox" name="memberPick" value="${esc(member.id)}" data-member-name="${esc(member.name)}" ${member.id === currentMemberId ? "checked" : ""}><span class="person-avatar">${esc(initials(member.name))}</span><strong>${esc(member.name)}</strong></label>`).join("")}</div>`
    : '<div class="member-picker-empty">登録済みメンバーはいません。名前を入力して参加登録できます。</div>';
  openModal(
    queued ? "キャンセル待ち" : allowPastRosterEdit ? "開催終了大会の参加メンバーを編集" : "参加メンバーを追加",
    allowPastRosterEdit
      ? "チーム内の参加記録を追加できます。開催後の記録なので定員を超えて追加できます。"
      : "登録済みメンバー、または名前を入力して追加できます。",
    `${choices}<div class="form-field member-custom-field"><label for="memberNames">名前を入力して追加</label><input class="form-input" id="memberNames" maxlength="160" placeholder="名前を入力（複数は「、」区切り）"></div><p class="helper-text">${queued ? "登録したメンバーは待ちリストに追加されます。" : allowPastRosterEdit ? "開催終了後の記録編集では、定員を超えて追加できます。" : "定員を超えた分は自動でキャンセル待ちになります。"}</p>`,
    `<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="addMember">選択した人を追加</button>`,
  );
  $("#memberNames").focus();
  $("#addMember").onclick = () => {
    const selectedMembers = $$("#modalRoot input[name=memberPick]:checked").map(
      (input) => ({ name: input.dataset.memberName, userId: input.value }),
    );
    const typedMembers = $("#memberNames")
      .value.split(/[、,，\n]+/)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => ({ name, userId: "" }));
    const entries = [
      ...new Map(
        [...selectedMembers, ...typedMembers]
          .filter((entry) => entry.name && entry.name.length <= 24)
          .map((entry) => [entry.userId || entry.name, entry]),
      ).values(),
    ];
    if (!entries.length)
      return notify("登録済みメンバーを選ぶか、名前を入力してください");
    let added = 0,
      waitlisted = 0,
      linked = 0;
    const memberId =
      SHARED_MODE && !guestMode
        ? String(window.MFCShared.getSession()?.user?.id || "")
        : "";
    for (const entry of entries) {
      const { name, userId } = entry;
      const existingPerson = [...e.players, ...e.waitlist].find(
        (person) =>
          (userId && person.userId === userId) ||
          (person.name === name &&
            (!person.userId || person.userId === userId)),
      );
      if (existingPerson) {
        if (memberId && userId === memberId && !existingPerson.userId) {
          existingPerson.userId = memberId;
          linked++;
        }
        continue;
      }
      const ownUserId =
        memberId &&
        (userId === memberId || (!userId && name === state.currentUser))
          ? memberId
          : "";
      const person = {
        name,
        paid: false,
        ...(ownUserId ? { userId: ownUserId } : {}),
      };
      if (queued || (!allowPastRosterEdit && e.players.length >= e.capacity)) {
        e.waitlist.push(person);
        waitlisted++;
      } else {
        e.players.push(person);
        added++;
      }
    }
    if (!added && !waitlisted && !linked)
      return notify("選んだメンバーはすでに登録されています");
    syncParticipationFee(e);
    persist();
    closeModal();
    refreshDetail(e.id);
    render();
    notify(
      `${added ? `${added}人を参加登録` : ""}${added && waitlisted ? "・" : ""}${waitlisted ? `${waitlisted}人を待ちリストへ` : ""}${linked ? `${added || waitlisted ? "・" : ""}${linked}人の登録をアカウントに紐づけ` : ""}`,
    );
  };
}
function openExpenseModal(e) {
  const payers = [
    ...new Set(
      [state.currentUser, e.organizer, ...e.players.map((p) => p.name)]
        .map((name) => String(name || "").trim())
        .filter(Boolean),
    ),
  ];
  if (!payers.length) payers.push("主催者");
  openModal(
    "経費を追加",
    "コート代や大会参加費など、立替額を記録します。",
    `<div class="form-grid"><div class="form-field full"><label>項目名</label><input class="form-input" id="expenseLabel" placeholder="例：コート代"></div><div class="form-field"><label>金額（円）</label><input class="form-input" id="expenseAmount" type="number" min="0" placeholder="例：12000"></div><div class="form-field"><label>立替した人</label><select class="form-select" id="expensePayer">${payers.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("")}</select></div></div>`,
    `<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="saveExpense">経費を記録</button>`,
  );
  $("#saveExpense").onclick = () => {
    const amount = +$("#expenseAmount").value,
      label = $("#expenseLabel").value.trim();
    if (!label || amount <= 0) return notify("項目名と金額を入力してください");
    e.expenses.push({
      label,
      amount,
      payer: $("#expensePayer").value || "主催者",
    });
    if (!persist()) {
      e.expenses.pop();
      return;
    }
    closeModal();
    render();
    if (selectedEvent === e.id) openDetail(e.id);
    notify("経費を追加しました");
  };
}
function routeInfo(e) {
  const destination = String(e.address || e.venue || "会場").trim();
  const map = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent("二子玉川駅")}&destination=${encodeURIComponent(destination)}&travelmode=transit`;
  return `<div class="route-box"><div class="route-box-head"><strong>${esc(destination || "会場")}</strong></div><p class="route-button-note">乗換や所要時間はGoogleマップでご確認ください。</p><a class="btn btn-primary route-transit-button" target="_blank" rel="noopener noreferrer" href="${map}">🚃 電車ルートを開く <span aria-hidden="true">↗</span></a></div>`;
}
function overviewMarkup(event) {
  const overview = event.overview || {};
  const facts = [
    overview.playersPerSide && ["試合人数", `${overview.playersPerSide}人制`],
    overview.matchFormat && ["試合形式", overview.matchFormat],
    overview.matchCount && ["試合数", overview.matchCount],
    overview.prize && ["賞品", overview.prize],
    overview.prizeDetails && ["賞品メモ", overview.prizeDetails],
    overview.spikes && ["スパイク", overview.spikes],
  ].filter(Boolean);
  if (!facts.length && event.type !== "大会") return "";
  const snapshot = event.sourceSnapshot || {};
  const endsAt = snapshot.endsAt || event.endsAt || "";
  const preservedFacts = [
    snapshot.startsAt && ["開催時間", `${fmtDate(snapshot.startsAt, { year: "numeric", month: "long", day: "numeric", weekday: "short" })} ${fmtTime(snapshot.startsAt)}${endsAt ? `〜${fmtTime(endsAt)}` : ""}`],
    snapshot.venue && ["会場", [snapshot.venue, snapshot.address].filter(Boolean).join(" ・ ")],
    snapshot.fee != null && ["参加費", `¥${yen(snapshot.fee)} / ${snapshot.feeUnit || "チーム"}`],
    snapshot.sourceStatus && ["公式受付状況", snapshot.sourceStatus],
  ].filter(Boolean);
  const allFacts = [...preservedFacts, ...facts];
  const description = String(snapshot.description || "").trim();
  return `<section class="panel detail-section tournament-overview" aria-label="大会概要"><div class="overview-heading"><span class="section-mark amber">✦</span><div><h2 class="panel-title">大会概要</h2><div class="panel-subtitle">取り込み時点の大会情報を保存しています</div></div></div>${allFacts.length ? `<div class="overview-facts">${allFacts.map(([label, value]) => `<div class="overview-fact"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join("")}</div>` : '<div class="section-empty-note">大会概要はまだ登録されていません。イベント情報を編集して追加できます。</div>'}${description ? `<details class="tournament-source-description"><summary>大会要項・説明を表示</summary><p>${esc(description)}</p></details>` : ""}${snapshot.fetchedAt ? `<p class="small-note">${esc(fmtDate(snapshot.fetchedAt, { year: "numeric", month: "numeric", day: "numeric" }))}取得時点の情報</p>` : ""}</section>`;
}
function currentMemberRegistration(event) {
  const memberId = currentMemberId();
  if (!memberId) return null;
  const player = event.players.find((person) => person.userId === memberId);
  if (player) return { person: player, waiting: false };
  const waiting = event.waitlist.find((person) => person.userId === memberId);
  return waiting ? { person: waiting, waiting: true } : null;
}
function memberJoinButton(event) {
  if (!SHARED_MODE || guestMode || !currentMemberId())
    return { label: "＋ メンバー追加", disabled: false };
  const registration = currentMemberRegistration(event);
  if (registration)
    return {
      label: registration.waiting ? "キャンセル待ち登録済み" : "参加登録済み",
      disabled: true,
    };
  const pastTournament = isPastTournament(event);
  if (new Date(event.date) < new Date() && !pastTournament)
    return { label: "開催終了", disabled: true };
  if (pastTournament) return { label: "参加登録", disabled: false };
  return event.players.length >= event.capacity
    ? { label: "キャンセル待ち登録", disabled: false }
    : { label: "参加登録", disabled: false };
}
function registerCurrentMember(event) {
  const memberId = currentMemberId();
  if (!memberId)
    return openMemberModal(event, event.players.length >= event.capacity);
  const registration = currentMemberRegistration(event);
  if (registration)
    return notify(
      registration.waiting
        ? "すでにキャンセル待ちに登録されています"
        : "すでに参加登録されています",
    );
  const name = String(state.currentUser || sharedDisplayName()).trim();
  const legacyPerson = [...event.players, ...event.waitlist].find(
    (person) => person.name === name && !person.userId,
  );
  if (legacyPerson) {
    legacyPerson.userId = memberId;
    persist();
    refreshDetail(event.id);
    render();
    notify("既存の参加登録をアカウントに紐づけました");
    return;
  }
  const person = { name, userId: memberId, paid: false };
  if (event.players.length >= event.capacity && !isPastTournament(event)) {
    event.waitlist.push(person);
    persist();
    refreshDetail(event.id);
    render();
    notify("定員に達しているため、キャンセル待ちに登録しました");
    return;
  }
  event.players.push(person);
  syncParticipationFee(event);
  persist();
  refreshDetail(event.id);
  render();
  notify("イベントに参加登録しました");
}
function detail(e) {
  const status = statusOf(e),
    counts = moneyForEvent(e),
    fill = Math.min(100, (e.players.length / Math.max(1, e.capacity)) * 100),
    joinButton = memberJoinButton(e),
    joinDisabled = joinButton.disabled ? "disabled" : "";
  const participationLabel =
    status === "done"
      ? isPastTournament(e)
        ? "チーム内の参加記録を追加できます"
        : "開催終了"
      : status === "closed"
        ? "公式受付終了（チーム内管理可）"
        : status === "full"
          ? "定員に達しました"
          : e.players.length < e.min
            ? `開催まであと${e.min - e.players.length}人`
            : `参加受付中 · あと${Math.max(0, e.capacity - e.players.length)}枠`;
  const roster = e.players.length
    ? e.players
        .map((p, i) => {
          const guestProtected = Boolean(
            SHARED_MODE && guestMode && (p.userId || p.paid),
          );
          const removeButton = guestProtected
            ? ""
            : `<button class="row-action" title="参加キャンセル（次のキャンセル待ちを自動繰り上げ）" aria-label="${esc(p.name)}さんの参加をキャンセルして次の人を自動繰り上げ" data-action="remove-player" data-id="${esc(e.id)}" data-index="${i}">×</button>`;
          return `<div class="member-row"><div class="person-avatar">${esc(initials(p.name))}</div><div class="person-name">${esc(p.name)}${p.name === e.organizer ? "<small>主催</small>" : ""}</div>${paymentControlMarkup(e, p, i, counts.each)}${removeButton}</div>`;
        })
        .join("")
    : '<div class="roster-empty"><span>＋</span><div><strong>参加メンバーはまだいません</strong><p>参加登録からメンバーを追加できます。</p></div></div>';
  const wait = e.waitlist.length
    ? e.waitlist
        .map(
          (p, i) =>
            `<div class="member-row wait-row"><div class="person-avatar wait-avatar">${esc(initials(p.name))}</div><div class="person-name">${esc(p.name)}<small>キャンセル待ち ${i + 1}番目</small></div><span class="wait-position">#${i + 1}</span>${e.players.length < e.capacity ? `<button class="btn btn-soft btn-sm" data-action="promote" data-id="${esc(e.id)}" data-index="${i}">参加へ繰り上げ</button>` : ""}<button class="row-action" title="待ちリストから削除" data-action="remove-wait" data-id="${esc(e.id)}" data-index="${i}">×</button></div>`,
        )
        .join("")
    : '<p class="section-empty-note">キャンセル待ちのメンバーはいません。</p>';
  const expenseRows = e.expenses
    .map(
      (x, i) =>
        `<div class="payment-line"><span>${esc(x.label)}<small>${esc(x.payer)}が立替</small></span><strong>¥${yen(x.amount)}</strong>${!x.autoType && !(SHARED_MODE && guestMode) ? `<button class="row-action" title="経費を削除" aria-label="${esc(x.label)}を削除" data-action="remove-expense" data-id="${esc(e.id)}" data-index="${i}">×</button>` : ""}</div>`,
    )
    .join("");
  const ownPayment = e.players.find(
    (person) => person.userId === currentMemberId(),
  );
  const paymentSummary = SHARED_MODE
    ? guestMode
      ? "メンバー限定"
      : ownPayment
        ? `自分：${ownPayment.paid ? "支払済み" : "未払い"}`
        : "自分の参加登録はありません"
    : `${e.players.filter((person) => person.paid).length}/${e.players.length}人 支払い済み`;
  const sourceHref = safeHttpsUrl(e.source);
  const resultMatches = Array.isArray(e.results) && e.results.length
    ? e.results
    : e.result
      ? [e.result]
      : [];
  const resultSummary = resultMatches.length
    ? `<div class="result-match-list">${resultMatches.map((match, index) => {
        const goals = Array.isArray(match.goals)
          ? match.goals.filter((goal) => goal && goal.scorer)
          : [];
        const goalList = goals.length
          ? `<ul class="result-goals">${goals.map((goal) => `<li><strong>${esc(goal.scorer)}</strong>${goal.assist ? `<span>アシスト：${esc(goal.assist)}</span>` : ""}</li>`).join("")}</ul>`
          : "";
        const goalkeepers = Array.isArray(match.goalkeepers)
          ? match.goalkeepers.filter((player) => player && typeof player === "object")
          : [];
        const defenders = Array.isArray(match.defenders)
          ? match.defenders.filter((player) => player != null)
          : [];
        const defenseSummary = goalkeepers.length || defenders.length
          ? `<div class="result-defense-summary">${goalkeepers.length ? `<span><strong>キーパー</strong> ${goalkeepers.map((player) => `${esc(player.name)}（${Math.max(0, Number(player.saves) || 0)}セーブ）`).join("、")}</span>` : ""}${defenders.length ? `<span><strong>ディフェンス</strong> ${defenders.map((player) => esc(typeof player === "string" ? player : player?.name || "")).filter(Boolean).join("、")}</span>` : ""}${Number(match.away) === 0 ? '<b class="clean-sheet-badge">クリーンシート</b>' : ""}</div>`
          : "";
        return `<article class="result-match-card"><div class="result-match-heading"><strong>第${index + 1}試合</strong><span>${esc(match.opponent || "対戦相手")}</span></div><div class="result-row"><strong>${esc(TEAM_NAME)}</strong><b>${Number(match.home) || 0}</b><span>—</span><b>${Number(match.away) || 0}</b><strong>${esc(match.opponent || "対戦相手")}</strong></div>${goalList}${defenseSummary}</article>`;
      }).join("")}</div>`
    : '<div class="section-empty-note">試合後にスコアを記録できます。</div>';
  return `<div class="detail-layout"><div class="detail-main"><div class="event-detail-summary-card"><section class="detail-hero"><div class="detail-hero-top"><div class="eyebrow">${esc(e.type.toUpperCase())} <span class="hero-separator">/</span> イベント詳細</div><div class="detail-statuses">${badge(status)}${e.sourceStatus && statusOf(e) !== "closed" ? externalStatusMarkup(e.sourceStatus) : ""}</div></div><h2>${esc(e.title)}</h2><div class="detail-location-row"><span>◷</span><strong>${fmtDate(e.date, { year: "numeric", month: "long", day: "numeric", weekday: "short" })}　${fmtTime(e.date)}〜</strong></div><div class="detail-location-row"><span>⌖</span><strong>${esc(e.venue)}</strong>${e.address ? `<small>${esc(e.address)}</small>` : ""}</div><div class="detail-summary-strip"><div><span>参加費</span><strong>${feeLabel(e)}</strong></div><div><span>参加人数</span><strong>${e.players.length}<i> / ${e.capacity}人</i></strong></div><div><span>開催最低人数</span><strong>${e.min}<i>人</i></strong></div><div><span>キャンセル待ち</span><strong>${e.waitlist.length}<i>人</i></strong></div></div><div class="detail-hero-actions"><span>${participationLabel}</span><div><button class="btn btn-light" data-action="edit" data-id="${esc(e.id)}">イベント情報を編集</button>${status === "done" && !isPastTournament(e) ? "" : `<button class="btn btn-lime" data-action="join" data-id="${esc(e.id)}" ${joinDisabled}>${joinButton.label}</button>`}</div></div></section>${overviewMarkup(e)}</div><section class="panel detail-section member-panel"><div class="panel-head"><div><div class="detail-section-title"><span class="section-mark green">♧</span><div><h2 class="panel-title">参加メンバー <span class="muted">${e.players.length} / ${e.capacity}</span></h2><div class="panel-subtitle">${e.players.length}人参加</div></div></div></div>${status === "done" ? isPastTournament(e) ? `<div class="past-tournament-actions"><button class="btn btn-primary btn-sm" data-action="join" data-id="${esc(e.id)}" ${joinDisabled}>${joinButton.label}</button><button class="btn btn-light btn-sm" data-action="edit-roster" data-id="${esc(e.id)}">参加メンバーを編集</button></div>` : `<button class="btn btn-primary btn-sm" data-action="edit-roster" data-id="${esc(e.id)}">参加メンバーを編集</button>` : `<button class="btn btn-primary btn-sm" data-action="join" data-id="${esc(e.id)}" ${joinDisabled}>${joinButton.label}</button>`}</div><div class="detail-capacity"><div class="detail-capacity-track"><span style="width:${fill}%"></span></div><span>${e.players.length < e.min ? `開催まであと${e.min - e.players.length}人` : `定員まであと${Math.max(0, e.capacity - e.players.length)}人`}</span></div><div class="roster-list">${roster}</div></section><section class="panel detail-section"><div class="panel-head"><div class="detail-section-title"><span class="section-mark amber">⌛</span><div><h2 class="panel-title">キャンセル待ち <span class="muted">${e.waitlist.length}人</span></h2><div class="panel-subtitle">参加キャンセル時、先頭の人が自動で繰り上がります</div></div></div></div><div class="roster-list">${wait}</div></section><section class="panel detail-section"><div class="panel-head"><div class="detail-section-title"><span class="section-mark blue">⚑</span><div><h2 class="panel-title">試合結果</h2><div class="panel-subtitle">スコアを記録してチームの戦績を残す</div></div></div><button class="btn btn-light btn-sm" data-action="result" data-id="${esc(e.id)}">${resultMatches.length ? "結果を編集" : "結果を記録"}　＋</button></div>${resultSummary}</section></div><aside class="detail-aside"><section class="panel detail-section"><div class="panel-head"><div class="detail-section-title"><span class="section-mark blue">🚃</span><div><h2 class="panel-title">アクセス</h2><div class="panel-subtitle">二子玉川駅からの電車ルート</div></div></div></div>${routeInfo(e)}</section><section class="panel detail-section expense-panel"><div class="panel-head"><div class="detail-section-title"><span class="section-mark green">￥</span><div><h2 class="panel-title">会計・精算</h2><div class="panel-subtitle">合計 ¥${yen(counts.total)} <span>·</span> 1人 ¥${yen(counts.each)}</div></div></div>${SHARED_MODE && guestMode ? "" : `<button class="add-expense" title="経費を追加" data-action="expense" data-id="${esc(e.id)}">＋</button>`}</div>${expenseRows ? `<div class="expense-rows">${expenseRows}</div>` : '<div class="section-empty-note compact-empty">経費が登録されると、参加者ごとの金額を計算します。</div>'}<div class="expense-panel-foot"><span>${paymentSummary}</span>${SHARED_MODE ? "" : `<button class="btn btn-soft btn-sm" data-action="toggle-all-paid" data-id="${esc(e.id)}">${e.players.every((p) => p.paid) ? "全員を未精算に" : "全員を精算済みに"}</button>`}</div></section>${e.description ? `<details class="panel detail-section note-panel"><summary class="event-note-summary"><span class="section-mark amber">☰</span><strong>イベントメモ</strong><span class="event-note-toggle"><span class="note-closed">タップして表示</span><span class="note-open">閉じる</span></span></summary><p class="small-note event-note-content">${esc(e.description)}</p></details>` : ""}${sourceHref ? `<a class="source-event-link" href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer"><span><small>公式情報</small><strong>大会ページを確認</strong></span><b>↗</b></a>` : ""}<div class="detail-local-note"><span>●</span>${SHARED_MODE ? "イベント情報は全員に共有されています。" : "このイベントの情報はこのブラウザに保存されています。"}</div></aside></div>`;
}
function openDetail(id) {
  const e = eventById(id);
  if (!e) return;
  selectedEvent = id;
  openModal(
    "イベント詳細",
    "",
    detail(e),
    `<button class="btn btn-light" data-close>閉じる</button>`,
    "event-detail-modal",
  );
}
function refreshDetail(id) {
  const e = eventById(id);
  if (e && $("#modalRoot .modal")) {
    const b = $("#modalRoot .modal-body");
    b.innerHTML = detail(e);
  }
}
function editEvent(e) {
  closeModal();
  createEvent({ ...e, date: e.date, type: e.type }, { isEdit: true });
  const form = $("#eventForm");
  $("#modalRoot .modal-foot #saveEvent").onclick = () => {
    if (!validateEventSource(form) || !form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form));
    const previous = {
      ...e,
      expenses: e.expenses.map((expense) => ({ ...expense })),
    };
    const oldSource = e.source || "";
    const venueChanged = e.venue !== d.venue.trim() || e.address !== d.address.trim();
    const capacity = Math.max(1, Math.floor(+d.capacity) || 1);
    const min = Math.min(capacity, Math.max(1, Math.floor(+d.min) || 1));
    Object.assign(e, {
      title: d.title.trim(),
      type: d.type,
      date: toJstISOString(d.date),
      venue: d.venue.trim(),
      address: d.address.trim(),
      capacity,
      min,
      fee: Math.max(0, +d.fee || 0),
      feeUnit: d.feeUnit || "人",
      source: safeHttpsUrl(d.source) || "",
      description: d.description.trim(),
      overview: overviewFromForm(d),
    });
    if (venueChanged) {
      delete e.latitude;
      delete e.longitude;
      delete e.locationLabel;
      delete e.locationProvider;
      delete e.locationError;
    }
    if (oldSource !== e.source) {
      e.sourceStatus = "";
      e.sourceProvider = "";
      e.sourceId = "";
      e.sourceFetchedAt = "";
      delete e.sourceSnapshot;
    }
    syncParticipationFee(e);
    if (!persist()) {
      Object.assign(e, previous);
      return;
    }
    closeModal();
    render();
    if (selectedEvent === e.id) openDetail(e.id);
    notify("イベント情報を更新しました");
  };
}

function resultModal(e) {
  const existingResults = Array.isArray(e.results) && e.results.length
    ? e.results
    : e.result
      ? [e.result]
      : [];
  let matches = (existingResults.length ? existingResults : [{ home: 0, away: 0 }]).map(
    (result) => ({
      opponent: String(result.opponent || ""),
      home: Number.isFinite(Number(result.home)) ? Number(result.home) : 0,
      away: Number.isFinite(Number(result.away)) ? Number(result.away) : 0,
      goals: Array.isArray(result.goals)
        ? result.goals
            .filter((goal) => goal && typeof goal === "object")
            .map((goal) => ({
              scorer: String(goal.scorer || ""),
              assist: String(goal.assist || ""),
            }))
        : [],
      goalkeepers: Array.isArray(result.goalkeepers)
        ? result.goalkeepers
            .filter((player) => player && typeof player === "object")
            .map((player) => ({
              name: String(player.name || ""),
              saves: Math.max(0, Math.floor(Number(player.saves) || 0)),
            }))
        : [],
      defenders: Array.isArray(result.defenders)
        ? result.defenders
            .map((player) => String(typeof player === "string" ? player : player?.name || ""))
            .filter(Boolean)
        : [],
    }),
  );
  const participantNames = [
    ...new Set(
      e.players
        .map((person) => String(person?.name || "").trim())
        .filter(Boolean),
    ),
  ];
  const nameField = (role, value, matchIndex, entryIndex) => {
    const isAssist = role === "assist";
    const attributes = `data-goal-${role}="${entryIndex}" data-match-index="${matchIndex}"`;
    if (!participantNames.length)
      return `<input class="form-input" ${attributes} maxlength="50" value="${esc(value)}" placeholder="${isAssist ? "なし（任意）" : "選手名を入力"}" ${isAssist ? "" : "required"}>`;
    const options = participantNames
      .map(
        (name) =>
          `<option value="${esc(name)}" ${value === name ? "selected" : ""}>${esc(name)}</option>`,
      )
      .join("");
    const legacyOption = value && !participantNames.includes(value)
      ? `<option value="${esc(value)}" selected>${esc(value)}（登録外）</option>`
      : "";
    return `<select class="form-select" ${attributes} ${isAssist ? "" : "required"}>${isAssist ? '<option value="">なし</option>' : '<option value="">選手を選択</option>'}${options}${legacyOption}</select>`;
  };
  const positionNameField = (role, value, entryIndex) => {
    const attribute = `data-${role}-name="${entryIndex}"`;
    if (!participantNames.length)
      return `<input class="form-input" ${attribute} maxlength="50" value="${esc(value)}" required placeholder="選手名を入力">`;
    const options = participantNames
      .map((name) => `<option value="${esc(name)}" ${value === name ? "selected" : ""}>${esc(name)}</option>`)
      .join("");
    const legacyOption = value && !participantNames.includes(value)
      ? `<option value="${esc(value)}" selected>${esc(value)}（登録外）</option>`
      : "";
    return `<select class="form-select" ${attribute} required><option value="">選手を選択</option>${options}${legacyOption}</select>`;
  };
  const renderMatches = () =>
    matches
      .map((match, matchIndex) => {
        const goals = match.goals.length
          ? match.goals.map((goal, goalIndex) => `<div class="goal-entry-row" data-goal-row="${goalIndex}"><label><span>得点者</span>${nameField("scorer", goal.scorer, matchIndex, goalIndex)}</label><label><span>アシスト</span>${nameField("assist", goal.assist, matchIndex, goalIndex)}</label><button class="row-action" type="button" data-remove-goal="${goalIndex}" aria-label="第${matchIndex + 1}試合 ${goalIndex + 1}点目を削除">×</button></div>`).join("")
          : `<p class="section-empty-note">${participantNames.length ? "得点者とアシスト者を参加メンバーから選んでください。" : "参加メンバーが未登録のため、得点者・アシスト者を直接入力できます。"} アシストは任意です。</p>`;
        const goalkeepers = match.goalkeepers.length
          ? match.goalkeepers.map((player, playerIndex) => `<div class="defensive-entry-row"><label><span>キーパー ${playerIndex + 1}</span>${positionNameField("goalkeeper", player.name, playerIndex)}</label><label><span>セーブ数</span><input class="form-input" data-goalkeeper-saves="${playerIndex}" type="number" min="0" max="99" step="1" value="${player.saves}" required></label><button class="row-action" type="button" data-remove-goalkeeper="${playerIndex}" aria-label="キーパー ${playerIndex + 1}を削除">×</button></div>`).join("")
          : '<p class="section-empty-note compact">キーパーの記録はまだありません。</p>';
        const defenders = match.defenders.length
          ? match.defenders.map((name, playerIndex) => `<div class="defensive-entry-row defender-entry-row"><label><span>ディフェンダー ${playerIndex + 1}</span>${positionNameField("defender", name, playerIndex)}</label><button class="row-action" type="button" data-remove-defender="${playerIndex}" aria-label="ディフェンダー ${playerIndex + 1}を削除">×</button></div>`).join("")
          : '<p class="section-empty-note compact">ディフェンダーの記録はまだありません。</p>';
        return `<article class="result-match-card" data-match-card="${matchIndex}"><div class="result-match-heading"><strong>第${matchIndex + 1}試合</strong>${matches.length > 1 ? `<button class="btn btn-light btn-sm" type="button" data-remove-match="${matchIndex}">試合を削除</button>` : ""}</div><div class="form-grid"><div class="form-field full"><label>対戦相手 / チーム名</label><input class="form-input" ${matchIndex === 0 ? 'id="opponent"' : `data-match-opponent="${matchIndex}"`} value="${esc(match.opponent)}" placeholder="例：ブルーチーム"></div><div class="form-field"><label>${esc(TEAM_NAME)}</label><input class="form-input" ${matchIndex === 0 ? 'id="homeScore"' : `data-match-home="${matchIndex}"`} type="number" min="0" max="99" value="${match.home}"></div><div class="form-field"><label>対戦チーム</label><input class="form-input" ${matchIndex === 0 ? 'id="awayScore"' : `data-match-away="${matchIndex}"`} type="number" min="0" max="99" value="${match.away}"></div><div class="form-field full goal-scorers-field"><div class="goal-scorers-heading"><strong>得点記録</strong><button class="btn btn-light btn-sm" type="button" data-add-goal="${matchIndex}">＋ 得点を追加</button></div><p class="small-note">${participantNames.length ? "参加メンバーから選択してください。" : "参加メンバーが未登録のため、選手名を直接入力してください。"} アシストは任意です。</p><div class="goal-entries">${goals}</div></div><section class="form-field full defensive-stats-field"><div class="goal-scorers-heading"><strong>キーパー・ディフェンス記録</strong><span class="small-note">出場した選手を何人でも追加できます</span></div><div class="defensive-role-group"><div class="defensive-role-heading"><strong>キーパー・セーブ数</strong><button class="btn btn-light btn-sm" type="button" data-add-goalkeeper="${matchIndex}">＋ キーパーを追加</button></div><div class="defensive-entries">${goalkeepers}</div></div><div class="defensive-role-group"><div class="defensive-role-heading"><strong>ディフェンダー</strong><button class="btn btn-light btn-sm" type="button" data-add-defender="${matchIndex}">＋ ディフェンダーを追加</button></div><div class="defensive-entries">${defenders}</div></div></section></div></article>`;
      })
      .join("");
  openModal(
    "試合結果を記録",
    "スコアと得点者・アシストに加え、各試合のキーパー、セーブ数、ディフェンダーを記録できます。",
    `<div class="result-matches-form"><div id="matchResults">${renderMatches()}</div><button class="btn btn-soft" type="button" id="addMatchResult">＋ 試合を追加</button></div>`,
    `<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="saveResult">結果を保存</button>`,
  );
  const readFormValues = () => {
    matches = matches.map((match, matchIndex) => {
      const card = $(`[data-match-card="${matchIndex}"]`);
      return {
        opponent: String(card.querySelector(matchIndex === 0 ? "#opponent" : `[data-match-opponent="${matchIndex}"]`)?.value || "").trim(),
        home: Number(card.querySelector(matchIndex === 0 ? "#homeScore" : `[data-match-home="${matchIndex}"]`)?.value),
        away: Number(card.querySelector(matchIndex === 0 ? "#awayScore" : `[data-match-away="${matchIndex}"]`)?.value),
        goals: match.goals.map((goal, goalIndex) => ({
          scorer: String(card.querySelector(`[data-goal-scorer="${goalIndex}"]`)?.value || "").trim(),
          assist: String(card.querySelector(`[data-goal-assist="${goalIndex}"]`)?.value || "").trim(),
        })),
        goalkeepers: match.goalkeepers.map((player, playerIndex) => ({
          name: String(card.querySelector(`[data-goalkeeper-name="${playerIndex}"]`)?.value || "").trim(),
          saves: Number(card.querySelector(`[data-goalkeeper-saves="${playerIndex}"]`)?.value),
        })),
        defenders: match.defenders.map((_, playerIndex) =>
          String(card.querySelector(`[data-defender-name="${playerIndex}"]`)?.value || "").trim(),
        ),
      };
    });
  };
  const bindMatchEvents = () => {
    $$("#matchResults input, #matchResults select").forEach((input) => {
      input.addEventListener("input", readFormValues);
      input.addEventListener("change", readFormValues);
    });
    $$("[data-add-goal]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        matches[Number(button.dataset.addGoal)].goals.push({ scorer: "", assist: "" });
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
        $(`[data-match-card="${button.dataset.addGoal}"] [data-goal-scorer="${matches[Number(button.dataset.addGoal)].goals.length - 1}"]`)?.focus();
      };
    });
    $$("[data-remove-goal]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        matches[Number(button.closest("[data-match-card]").dataset.matchCard)].goals.splice(Number(button.dataset.removeGoal), 1);
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
      };
    });
    $$("[data-add-goalkeeper]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        const matchIndex = Number(button.dataset.addGoalkeeper);
        matches[matchIndex].goalkeepers.push({ name: "", saves: 0 });
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
        $(`[data-match-card="${matchIndex}"] [data-goalkeeper-name="${matches[matchIndex].goalkeepers.length - 1}"]`)?.focus();
      };
    });
    $$("[data-remove-goalkeeper]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        const matchIndex = Number(button.closest("[data-match-card]").dataset.matchCard);
        matches[matchIndex].goalkeepers.splice(Number(button.dataset.removeGoalkeeper), 1);
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
      };
    });
    $$("[data-add-defender]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        const matchIndex = Number(button.dataset.addDefender);
        matches[matchIndex].defenders.push("");
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
        $(`[data-match-card="${matchIndex}"] [data-defender-name="${matches[matchIndex].defenders.length - 1}"]`)?.focus();
      };
    });
    $$("[data-remove-defender]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        const matchIndex = Number(button.closest("[data-match-card]").dataset.matchCard);
        matches[matchIndex].defenders.splice(Number(button.dataset.removeDefender), 1);
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
      };
    });
    $$("[data-remove-match]").forEach((button) => {
      button.onclick = () => {
        readFormValues();
        matches.splice(Number(button.dataset.removeMatch), 1);
        $("#matchResults").innerHTML = renderMatches();
        bindMatchEvents();
      };
    });
  };
  bindMatchEvents();
  $("#addMatchResult").onclick = () => {
    if (matches.length >= 10) return notify("1イベントに記録できる試合は10試合までです");
    readFormValues();
    matches.push({ opponent: "", home: 0, away: 0, goals: [], goalkeepers: [], defenders: [] });
    $("#matchResults").innerHTML = renderMatches();
    bindMatchEvents();
    $(`[data-match-card="${matches.length - 1}"] #opponent, [data-match-opponent="${matches.length - 1}"]`)?.focus();
  };
  $("#saveResult").onclick = () => {
    readFormValues();
    if (!matches.length) return notify("試合結果を1試合以上入力してください");
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      if (!Number.isInteger(match.home) || match.home < 0 || match.home > 99 || !Number.isInteger(match.away) || match.away < 0 || match.away > 99)
        return notify(`第${index + 1}試合のスコアは0〜99の整数で入力してください`);
      if (match.goals.some((goal) => !goal.scorer))
        return notify(`第${index + 1}試合の得点者を選択・入力するか、空欄の得点記録を削除してください`);
      if (match.goals.some((goal) => goal.assist && goal.assist === goal.scorer))
        return notify(`第${index + 1}試合の得点者とアシスト者を別の選手にしてください`);
      if (match.goals.length > match.home)
        return notify(`第${index + 1}試合の得点記録がチームの得点を超えています`);
      if (match.goalkeepers.some((player) => !player.name))
        return notify(`第${index + 1}試合のキーパーを選択・入力してください`);
      if (match.goalkeepers.some((player) => !Number.isInteger(player.saves) || player.saves < 0 || player.saves > 99))
        return notify(`第${index + 1}試合のセーブ数は0〜99の整数で入力してください`);
      if (match.defenders.some((name) => !name))
        return notify(`第${index + 1}試合のディフェンダーを選択・入力してください`);
      match.opponent = match.opponent || "対戦相手";
    }
    const previousResults = e.results;
    const previousResult = e.result;
    e.results = matches.map((match) => ({
      ...match,
      goals: match.goals.map((goal) => ({ ...goal })),
      goalkeepers: match.goalkeepers.map((player) => ({ ...player })),
      defenders: [...match.defenders],
    }));
    e.result = e.results[0];
    if (!persist()) {
      e.results = previousResults;
      e.result = previousResult;
      return;
    }
    closeModal();
    render();
    openDetail(e.id);
    notify("試合結果を保存しました");
  };
}
function handleAction(el) {
  const action = el.dataset.action,
    e = eventById(el.dataset.id || selectedEvent);
  if (
    SHARED_MODE &&
    guestMode &&
    ["expense", "remove-expense", "paid", "toggle-all-paid"].includes(action)
  )
    return notify("支払いの確認・更新はメンバーログインが必要です");
  if (action === "create") return createEvent();
  if (action === "calendar-create")
    return createEvent({
      date: `${selectedCalendarDay || calendarKey(new Date())}T19:00:00+09:00`,
    });
  if (!e) return;
  if (action === "join") {
    const pastTournament = isPastTournament(e);
    if (new Date(e.date) < new Date() && !pastTournament)
      return notify("終了したイベントには参加登録できません");
    if (SHARED_MODE && !guestMode) return registerCurrentMember(e);
    return openMemberModal(
      e,
      !pastTournament && e.players.length >= e.capacity,
      pastTournament,
    );
  }
  if (action === "join-wait") return openMemberModal(e, true);
  if (action === "edit") return editEvent(e);
  if (action === "edit-roster") return openMemberModal(e, false, true);
  if (action === "expense") return openExpenseModal(e);
  if (action === "remove-expense") {
    const idx = Number(el.dataset.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= e.expenses.length) return;
    const removed = e.expenses[idx];
    if (removed?.autoType) return;
    e.expenses.splice(idx, 1);
    persist();
    refreshDetail(e.id);
    render();
    notify(`${removed.label}を削除しました`);
    return;
  }
  if (action === "result") return resultModal(e);
  if (action === "mvp-vote") return openMvpVote(e);
  if (action === "paid") {
    const idx = Number(el.dataset.index);
    const p = Number.isInteger(idx) ? e.players[idx] : null;
    if (!p) return;
    p.paid = !p.paid;
    persist();
    refreshDetail(e.id);
    render();
    return;
  }
  if (action === "remove-player") {
    const idx = Number(el.dataset.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= e.players.length) return;
    const target = e.players[idx];
    if (SHARED_MODE && guestMode && (target.userId || target.paid))
      return notify("メンバーの参加登録はゲストから削除できません");
    const p = e.players.splice(idx, 1)[0];
    if (e.waitlist.length && e.players.length < e.capacity) {
      const promoted = e.waitlist.shift();
      e.players.push(promoted);
      notify(
        `${p.name}さんのキャンセルにより、${promoted.name}さんを自動繰り上げしました`,
      );
    } else notify(`${p.name}さんの参加を取り消しました`);
    syncParticipationFee(e);
    persist();
    refreshDetail(e.id);
    render();
    return;
  }
  if (action === "remove-wait") {
    const idx = Number(el.dataset.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= e.waitlist.length) return;
    e.waitlist.splice(idx, 1);
    persist();
    refreshDetail(e.id);
    render();
    return;
  }
  if (action === "promote") {
    const idx = Number(el.dataset.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= e.waitlist.length) return;
    const p = e.waitlist.splice(idx, 1)[0];
    e.players.push(p);
    syncParticipationFee(e);
    persist();
    refreshDetail(e.id);
    render();
    notify(`${p.name}さんを参加者に繰り上げました`);
    return;
  }
  if (action === "toggle-all-paid") {
    const val = !e.players.every((p) => p.paid);
    e.players.forEach((p) => (p.paid = val));
    persist();
    refreshDetail(e.id);
    render();
    notify(val ? "全員を精算済みにしました" : "全員を未精算にしました");
  }
}

document.addEventListener("change", (e) => {
  const input = e.target.closest("[data-paid-index]");
  if (!input) return;
  const event = eventById(input.dataset.id);
  if (!event) return;
  const person = event.players[+input.dataset.paidIndex];
  if (!person) return;
  if (SHARED_MODE && (guestMode || person.userId !== currentMemberId())) {
    refreshDetail(event.id);
    notify("自分の支払いだけ更新できます");
    return;
  }
  person.paid = input.checked;
  persist();
  refreshDetail(event.id);
  render();
  notify(input.checked ? "支払い済みにしました" : "未払いに戻しました");
});
document.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]");
  if (action) {
    handleAction(action);
    return;
  }
  const g = e.target.closest("[data-go]");
  if (g) {
    go(g.dataset.go);
    return;
  }
  const op = e.target.closest("[data-open]");
  if (op) {
    openDetail(op.dataset.open);
    return;
  }
});
document.addEventListener("click", (e) => {
  if (e.target.closest(".nav-item"))
    go(e.target.closest(".nav-item").dataset.view);
});
document.addEventListener("click", (e) => {
  const shift = e.target.closest("[data-calendar-shift]");
  if (shift) {
    calendarCursor.setUTCMonth(
      calendarCursor.getUTCMonth() + Number(shift.dataset.calendarShift),
    );
    selectedCalendarDay = `${calendarCursor.getUTCFullYear()}-${String(calendarCursor.getUTCMonth() + 1).padStart(2, "0")}-01`;
    renderCalendar();
    return;
  }
  if (e.target.closest("[data-calendar-today]")) {
    const p = tokyoParts(new Date());
    calendarCursor = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, 1));
    selectedCalendarDay = calendarKey(new Date());
    renderCalendar();
    return;
  }
  const day = e.target.closest("[data-calendar-day]");
  if (day) {
    selectedCalendarDay = day.dataset.calendarDay;
    renderCalendar();
  }
});
$("#mobileMenu").onclick = () =>
  setSidebarOpen(!$("#sidebar").classList.contains("open"));
$("#sidebarScrim").onclick = () => setSidebarOpen(false);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("#sidebar").classList.contains("open"))
    setSidebarOpen(false);
});

function sharedDisplayName() {
  const user = window.MFCShared?.getSession()?.user;
  return (
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0] ||
    "チームメンバー"
  );
}
function normalizeSharedPayload(payload, displayName = sharedDisplayName()) {
  const source = payload && typeof payload === "object" ? payload : {};
  const events = Array.isArray(source.events) ? source.events : [];
  return {
    ...initial,
    ...source,
    currentUser: displayName,
    teamMembers: [],
    events: events
      .filter(
        (event) => event && typeof event === "object" && !Array.isArray(event),
      )
      .map((event, index) => {
        const cleaned = {
          ...event,
          id: String(event.id || `shared-${index + 1}`),
          title: String(event.title || "名称未設定のイベント"),
          type: String(event.type || "練習会"),
          date: Number.isNaN(Date.parse(event.date))
            ? new Date().toISOString()
            : event.date,
          venue: String(event.venue || "会場未設定"),
          address: String(event.address || ""),
          capacity: Math.max(1, Number(event.capacity) || 12),
          min: Math.max(1, Number(event.min) || 1),
          fee: Math.max(0, Number(event.fee) || 0),
          feeUnit: event.feeUnit === "チーム" ? "チーム" : "人",
          organizer: String(
            event.organizer === PLACEHOLDER_MEMBER
              ? ""
              : event.organizer || displayName,
          ),
          description: String(event.description || ""),
          overview: {
            ...inferTournamentOverview(event.description || ""),
            ...(event.overview && typeof event.overview === "object"
              ? event.overview
              : {}),
          },
          players: Array.isArray(event.players) ? event.players : [],
          waitlist: Array.isArray(event.waitlist) ? event.waitlist : [],
          expenses: Array.isArray(event.expenses) ? event.expenses : [],
        };
        cleaned.players = cleaned.players
          .filter(
            (person) =>
              person &&
              (typeof person === "string" || typeof person === "object"),
          )
          .map((person) =>
            typeof person === "string"
              ? { name: person, paid: false }
              : {
                  ...person,
                  name: String(person.name || ""),
                  paid: Boolean(person.paid),
                },
          )
          .filter(
            (person) => person.name && person.name !== PLACEHOLDER_MEMBER,
          );
        cleaned.waitlist = cleaned.waitlist
          .filter(
            (person) =>
              person &&
              (typeof person === "string" || typeof person === "object"),
          )
          .map((person) =>
            typeof person === "string"
              ? { name: person, paid: false }
              : {
                  ...person,
                  name: String(person.name || ""),
                  paid: Boolean(person.paid),
                },
          )
          .filter(
            (person) => person.name && person.name !== PLACEHOLDER_MEMBER,
          );
        cleaned.expenses = cleaned.expenses
          .filter((expense) => expense && typeof expense === "object")
          .map((expense) => ({
            ...expense,
            label: String(expense.label || "経費"),
            payer: String(
              expense.payer === PLACEHOLDER_MEMBER
                ? "主催者"
                : expense.payer || displayName,
            ),
            amount: Math.max(0, Number(expense.amount) || 0),
          }));
        syncParticipationFee(cleaned);
        return cleaned;
      }),
  };
}
function localRecoveryEvents() {
  const currentEvents = Array.isArray(state?.events) ? state.events : [];
  const existingIds = new Set(currentEvents.map((event) => String(event.id || "")));
  const existingSources = new Set(currentEvents.map((event) => String(event.source || "")).filter(Boolean));
  return Array.isArray(localMigrationState?.events)
    ? localMigrationState.events.filter((event) =>
        event &&
        typeof event === "object" &&
        !["e1", "e2", "e3"].includes(event.id) &&
        !existingIds.has(String(event.id || "")) &&
        (!event.source || !existingSources.has(String(event.source))),
      )
    : [];
}
function localRecoveryEventCount() {
  return localRecoveryEvents().length;
}
function offerLocalDataRecovery() {
  const missingEvents = localRecoveryEvents();
  if (!missingEvents.length || !sharedTeam || document.querySelector("#modalRoot .modal")) return;
  openModal(
    "この端末に以前のデータがあります",
    "共有にない端末内イベントが見つかりました。",
    `<div class="shared-settings-copy"><p>このブラウザに保存されている<strong>${missingEvents.length}件</strong>のイベントを、共有データに追加できます。</p><p>現在の共有イベントはそのまま残ります。端末内の保存データも削除しません。</p></div>`,
    `<button class="btn btn-light" data-close>今回はしない</button><button class="btn btn-primary" id="restoreLocalDataNow">不足分を共有に追加</button>`,
  );
  $("#restoreLocalDataNow").onclick = async () => {
    const button = $("#restoreLocalDataNow");
    button.disabled = true;
    button.textContent = "追加しています…";
    const previous = state;
    const restored = normalizeSharedPayload(
      { ...state, events: [...state.events, ...missingEvents] },
      sharedDisplayName(),
    );
    sharedSavePending++;
    try {
      const result = await (sharedSaveQueue = sharedSaveQueue
        .catch(() => {})
        .then(() => window.MFCShared.saveTeamState(restored)));
      state = restored;
      sharedTeam.revision = result.revision;
      lastSyncedPayload = JSON.parse(JSON.stringify(restored));
      closeModal();
      render();
      notify(`${missingEvents.length}件の端末内イベントを共有に追加しました`);
    } catch (error) {
      state = previous;
      button.disabled = false;
      button.textContent = "不足分を共有に追加";
      notify(`追加できませんでした: ${error.message}`);
    } finally {
      sharedSavePending = Math.max(0, sharedSavePending - 1);
    }
  };
}
function loginErrorMessage(error) {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "");
  const detail = code ? `\nエラーコード: ${code}` : message ? `\n詳細: ${message}` : "";
  if (["invalid_credentials", "invalid_grant", "user_not_found"].includes(code) || /invalid login credentials|invalid email or password/i.test(message))
    return `メールアドレスまたはパスワードが正しくありません。入力内容を確認するか、「パスワードを忘れた方」から再設定してください。${detail}`;
  if (["email_not_confirmed", "email_unverified"].includes(code) || /email not confirmed|email address not confirmed/i.test(message))
    return `メールアドレスの確認がまだ完了していません。登録時の確認メールにあるリンクを開いてください。見当たらない場合は迷惑メールもご確認ください。${detail}`;
  if (["user_banned", "user_disabled"].includes(code) || /user .*banned|account.*disabled/i.test(message))
    return `このアカウントは現在ログインできない状態です。チーム管理者にお問い合わせください。${detail}`;
  if (["over_request_rate_limit", "over_email_send_rate_limit", "too_many_requests"].includes(code) || error?.status === 429)
    return `ログイン試行が短時間に集中しています。少し待ってからもう一度お試しください。${detail}`;
  if (/failed to fetch|networkerror|network request failed|fetch failed/i.test(message))
    return `サーバーに接続できませんでした。インターネット接続を確認して、もう一度お試しください。${detail}`;
  if (error?.status === 401 || /invalid api key|apikey/i.test(message))
    return `認証サービスの設定でログインを確認できませんでした。時間をおいて再試行し、解決しない場合は管理者にお問い合わせください。${detail}`;
  if (error?.status >= 500)
    return `認証サービスで一時的なエラーが発生しました。少し待ってからもう一度お試しください。${detail}`;
  return `ログインできませんでした。メールアドレスとパスワードを確認してください。${detail}`;
}
function setSharedGateMessage(text, isError = false) {
  const message = $("#sharedGateMessage");
  if (!message) return;
  message.textContent = text;
  message.classList.toggle("is-error", isError);
}
function sharedGateSetupMarkup(message, setupFailure) {
  if (!setupFailure) return "";
  const raw = String(message || "");
  const missingClubRpc =
    /get_or_create_club/i.test(raw) &&
    /(schema cache|could not find|not found)/i.test(raw);
  const anonymousDisabled =
    /anonymous/i.test(raw) && /(disabled|not enabled|not allowed)/i.test(raw);
  if (missingClubRpc) {
    return '<section class="shared-gate-alert" role="alert"><div class="shared-alert-icon" aria-hidden="true">!</div><div><strong>共有データベースの初期設定が必要です</strong><p>ゲスト共有に必要なデータベース関数がまだ見つかりません。SupabaseのSQL Editorで <code>supabase/single-club-guest-migration.sql</code> を実行してください。実行後、ここから再接続できます。</p><button class="btn btn-light shared-retry-button" id="retrySharedConnection" type="button">設定後にもう一度接続</button></div></section>';
  }
  if (anonymousDisabled) {
    return '<section class="shared-gate-alert" role="alert"><div class="shared-alert-icon" aria-hidden="true">!</div><div><strong>ゲスト利用が無効になっています</strong><p>Supabaseの Authentication 設定で <b>Anonymous Sign-ins</b> を有効にしてください。メンバーアカウントでのログインは引き続き利用できます。</p><button class="btn btn-light shared-retry-button" id="retrySharedConnection" type="button">設定後にもう一度接続</button></div></section>';
  }
  return `<section class="shared-gate-alert" role="alert"><div class="shared-alert-icon" aria-hidden="true">!</div><div><strong>共有イベントに接続できませんでした</strong><p>通信状態とSupabaseの設定をご確認のうえ、再試行してください。</p><details><summary>技術情報</summary><code>${esc(raw)}</code></details><button class="btn btn-light shared-retry-button" id="retrySharedConnection" type="button">接続を再試行</button></div></section>`;
}
async function activateGuestWorkspace(showNotice = true) {
  try {
    if (!window.MFCShared.getSession()?.access_token)
      await window.MFCShared.signInAnonymously();
    guestMode = window.MFCShared.isAnonymous();
    const connected = await enterSharedWorkspace();
    if (connected && showNotice)
      notify("ゲストとして接続しました。イベント変更は全員に共有されます。");
  } catch (error) {
    showSharedAuthGate(error.message, true);
  }
}
async function switchGuestToAccount() {
  await window.MFCShared.signOut();
  guestMode = false;
  closeModal();
  document.body.classList.remove("shared-guest", "guest-workspace");
  showSharedAuthGate("メンバーとしてログインしてください。");
}
function setSharedAuthMode(mode) {
  const isSignup = mode === "signup";
  const loginTab = $("#sharedLoginTab");
  const signupTab = $("#sharedSignupTab");
  const loginForm = $("#sharedLoginForm");
  const signupForm = $("#sharedSignupForm");
  if (!loginTab || !signupTab || !loginForm || !signupForm) return;
  loginTab.setAttribute("aria-selected", String(!isSignup));
  signupTab.setAttribute("aria-selected", String(isSignup));
  loginForm.hidden = isSignup;
  signupForm.hidden = !isSignup;
  if ($("#sharedRecoveryRequestForm")) $("#sharedRecoveryRequestForm").hidden = true;
  if ($("#sharedRecoveryCompleteForm")) $("#sharedRecoveryCompleteForm").hidden = true;
  if ($(".shared-auth-tabs")) $(".shared-auth-tabs").hidden = false;
  if ($(".shared-guest-entry")) $(".shared-guest-entry").hidden = false;
  setSharedGateMessage("");
  const activeInput = isSignup ? $("#signupDisplayName") : $("#loginEmail");
  activeInput?.focus();
}
function showSharedAuthGate(message = "", setupFailure = false, recoveryMode = false, recoveryToken = "") {
  const gate = $("#sharedGate");
  gate.hidden = false;
  document.body.classList.add("shared-gate-open");
  gate.innerHTML = `<div class="shared-gate-card"><aside class="shared-gate-brand"><div class="shared-gate-brand-top"><span class="shared-gate-mark">MFC</span><span class="shared-gate-kicker">MICKEY FOOTBALL CLUB</span></div><div class="shared-gate-brand-copy"><span class="shared-gate-eyebrow">PLAY TOGETHER</span><h1>予定も参加も、<br>ここからひとつに。</h1><p>チームのイベントをみんなで見て、つくって、参加しよう。</p></div><ul class="shared-gate-benefits"><li><span>01</span>イベントと参加状況を共有</li><li><span>02</span>ゲストでもすぐに参加登録</li><li><span>03</span>支払い管理はメンバー専用</li></ul><span class="shared-gate-brand-foot">PLAYBOOK <i>·</i> TEAM SPACE</span></aside><section class="shared-gate-content"><div class="shared-gate-heading"><span class="shared-gate-mobile-mark">MFC</span><span class="shared-gate-eyebrow">WELCOME TO THE TEAM</span><h2>MICKEY FOOTBALL CLUB</h2><p>利用方法を選んでください</p></div>${sharedGateSetupMarkup(message, setupFailure)}<section class="shared-guest-entry"><div><span class="shared-entry-eyebrow">アカウントなしでOK</span><strong>まずはイベントを見てみる</strong><small>ゲストでも予定の作成・編集・参加登録ができます。</small></div><button class="btn btn-primary" id="sharedGuestMode" type="button"><span>ゲストとして続ける</span><span aria-hidden="true">→</span></button><p>イベントの変更はチーム全員に共有されます。</p></section><div class="shared-gate-divider"><span>メンバー機能を使う</span></div><div class="shared-auth-tabs" role="tablist" aria-label="メンバーアカウント"><button id="sharedLoginTab" type="button" role="tab" aria-selected="true" aria-controls="sharedLoginForm">ログイン</button><button id="sharedSignupTab" type="button" role="tab" aria-selected="false" aria-controls="sharedSignupForm">新規登録</button></div><form id="sharedLoginForm" class="shared-auth-form" role="tabpanel" aria-labelledby="sharedLoginTab"><label for="loginEmail">メールアドレス</label><input class="form-input" id="loginEmail" type="email" autocomplete="email" required placeholder="you@example.com"><label for="loginPassword">パスワード</label><input class="form-input" id="loginPassword" type="password" autocomplete="current-password" required placeholder="パスワードを入力"><button class="btn btn-primary shared-auth-submit" type="submit">ログイン <span aria-hidden="true">→</span></button><button class="shared-forgot-password" id="forgotPasswordButton" type="button">パスワードを忘れた方</button></form><form id="sharedRecoveryRequestForm" class="shared-auth-form" hidden><label for="resetEmail">登録メールアドレス</label><input class="form-input" id="resetEmail" type="email" autocomplete="email" required placeholder="you@example.com"><button class="btn btn-primary shared-auth-submit" type="submit">再設定メールを送信</button><button class="shared-forgot-password" id="backToLoginButton" type="button">ログインに戻る</button></form><form id="sharedRecoveryCompleteForm" class="shared-auth-form" hidden><label for="recoveryPassword">新しいパスワード <span>8文字以上</span></label><input class="form-input" id="recoveryPassword" type="password" autocomplete="new-password" minlength="8" required placeholder="新しいパスワード"><label for="recoveryPasswordConfirm">新しいパスワード（確認）</label><input class="form-input" id="recoveryPasswordConfirm" type="password" autocomplete="new-password" minlength="8" required placeholder="もう一度入力"><button class="btn btn-primary shared-auth-submit" type="submit">パスワードを変更</button></form><form id="sharedSignupForm" class="shared-auth-form" role="tabpanel" aria-labelledby="sharedSignupTab" hidden><label for="signupDisplayName">表示名</label><input class="form-input" id="signupDisplayName" type="text" autocomplete="name" maxlength="32" required placeholder="表示名を入力"><label for="signupEmail">メールアドレス</label><input class="form-input" id="signupEmail" type="email" autocomplete="email" required placeholder="you@example.com"><label for="signupPassword">パスワード <span>8文字以上</span></label><input class="form-input" id="signupPassword" type="password" autocomplete="new-password" minlength="8" required placeholder="8文字以上で設定"><button class="btn btn-primary shared-auth-submit" type="submit">メンバーアカウントを作成 <span aria-hidden="true">→</span></button></form><p id="sharedGateMessage" class="shared-gate-message" role="status" aria-live="polite">${setupFailure ? "" : esc(message)}</p><p class="shared-gate-privacy">メンバーアカウントでは、自分の参加・支払い状況を確認できます。</p></section></div>`;
  $("#sharedGuestMode").onclick = () => activateGuestWorkspace();
  $("#sharedLoginTab").onclick = () => setSharedAuthMode("login");
  $("#sharedSignupTab").onclick = () => setSharedAuthMode("signup");
  $("#forgotPasswordButton").onclick = () => {
    $("#sharedLoginForm").hidden = true;
    $("#sharedSignupForm").hidden = true;
    $(".shared-auth-tabs").hidden = true;
    $("#sharedRecoveryRequestForm").hidden = false;
    $("#resetEmail").value = $("#loginEmail").value.trim();
    $("#resetEmail").focus();
    setSharedGateMessage("");
  };
  $("#backToLoginButton").onclick = () => setSharedAuthMode("login");
  $("#sharedRecoveryRequestForm").onsubmit = async (event) => {
    event.preventDefault();
    const button = $("#sharedRecoveryRequestForm button[type=submit]");
    button.disabled = true;
    button.textContent = "送信しています…";
    setSharedGateMessage("再設定メールを送信しています…");
    try {
      await window.MFCShared.requestPasswordReset(
        $("#resetEmail").value.trim(),
        `${window.location.origin}${window.location.pathname}`,
      );
      setSharedGateMessage("該当するアカウントがある場合、パスワード再設定リンクをメールで送信しました。メールをご確認ください。");
    } catch (error) {
      setSharedGateMessage(error.message || "再設定メールを送信できませんでした。", true);
    } finally {
      button.disabled = false;
      button.textContent = "再設定メールを送信";
    }
  };
  $("#sharedRecoveryCompleteForm").onsubmit = async (event) => {
    event.preventDefault();
    const password = $("#recoveryPassword").value;
    const confirmation = $("#recoveryPasswordConfirm").value;
    if (password.length < 8)
      return setSharedGateMessage("パスワードは8文字以上で入力してください。", true);
    if (password !== confirmation)
      return setSharedGateMessage("確認用パスワードが一致しません。", true);
    const button = $("#sharedRecoveryCompleteForm button[type=submit]");
    button.disabled = true;
    setSharedGateMessage("パスワードを変更しています…");
    try {
      await window.MFCShared.updatePassword(password, recoveryToken);
      window.history.replaceState({}, document.title, window.location.pathname);
      $("#sharedRecoveryCompleteForm").hidden = true;
      $(".shared-guest-entry").hidden = false;
      if ($(".shared-gate-divider")) $(".shared-gate-divider").hidden = false;
      $(".shared-auth-tabs").hidden = false;
      const gateTitle = $("#sharedGate .shared-gate-heading h2");
      const gateSubtitle = $("#sharedGate .shared-gate-heading p");
      if (gateTitle) gateTitle.textContent = "MICKEY FOOTBALL CLUB";
      if (gateSubtitle) gateSubtitle.textContent = "利用方法を選んでください";
      setSharedAuthMode("login");
      setSharedGateMessage("パスワードを変更しました。新しいパスワードでログインしてください。");
    } catch (error) {
      setSharedGateMessage(error.message || "パスワードを変更できませんでした。再設定メールをもう一度送信してください。", true);
    } finally {
      button.disabled = false;
    }
  };
  $("#retrySharedConnection")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "接続しています…";
    if (!window.MFCShared.getSession()?.access_token) {
      await activateGuestWorkspace(false);
      return;
    }
    await enterSharedWorkspace();
  });
  $("#sharedLoginForm").onsubmit = async (event) => {
    event.preventDefault();
    const email = $("#loginEmail").value.trim();
    const password = $("#loginPassword").value;
    const button = $("#sharedLoginForm button[type=submit]");
    button.disabled = true;
    setSharedGateMessage("ログインしています…");
    try {
      await window.MFCShared.signIn(email, password);
      await enterSharedWorkspace();
    } catch (error) {
      setSharedGateMessage(loginErrorMessage(error), true);
    } finally {
      button.disabled = false;
    }
  };
  $("#sharedSignupForm").onsubmit = async (event) => {
    event.preventDefault();
    const email = $("#signupEmail").value.trim();
    const password = $("#signupPassword").value;
    const displayName = $("#signupDisplayName").value.trim();
    const button = $("#sharedSignupForm button[type=submit]");
    button.disabled = true;
    setSharedGateMessage("アカウントを作成しています…");
    try {
      const result = await window.MFCShared.signUp(
        email,
        password,
        displayName,
      );
      if (!result.access_token) {
        setSharedAuthMode("login");
        setSharedGateMessage(
          "確認メールを送信しました。メール内のリンクを確認した後、ログインしてください。",
        );
        return;
      }
      await enterSharedWorkspace();
    } catch (error) {
      setSharedGateMessage(error.message, true);
    } finally {
      button.disabled = false;
    }
  };
  if (recoveryMode) {
    $(".shared-guest-entry").hidden = true;
    $(".shared-gate-divider").hidden = true;
    $(".shared-auth-tabs").hidden = true;
    $("#sharedLoginForm").hidden = true;
    $("#sharedSignupForm").hidden = true;
    $("#sharedRecoveryRequestForm").hidden = true;
    $("#sharedRecoveryCompleteForm").hidden = false;
    $("#sharedGate .shared-gate-heading h2").textContent = "パスワード再設定";
    $("#sharedGate .shared-gate-heading p").textContent = "新しいパスワードを設定してください";
    $("#recoveryPassword").focus();
  } else if (setupFailure) $("#retrySharedConnection")?.focus();
  else if (message) setSharedGateMessage(message);
  else $("#sharedGuestMode").focus();
}
function applySharedSnapshot(snapshot, announce = false) {
  sharedTeam = snapshot;
  registeredMembers = (Array.isArray(snapshot.members) ? snapshot.members : [])
    .filter((member) => member && typeof member === "object")
    .map((member) => ({
      id: String(member.id || ""),
      name: String(member.name || "").trim(),
    }))
    .filter(
      (member) =>
        member.id && member.name && member.name !== PLACEHOLDER_MEMBER,
    );
  guestMode = Boolean(window.MFCShared.isAnonymous());
  const shouldOfferLocalRecovery =
    !guestMode &&
    !localRecoveryPrompted &&
    localRecoveryEventCount() > 0;
  if (shouldOfferLocalRecovery) localRecoveryPrompted = true;
  state = normalizeSharedPayload(snapshot.payload, sharedDisplayName());
  lastSyncedPayload = JSON.parse(JSON.stringify(state));
  $("#sharedGate").hidden = true;
  document.body.classList.remove(
    "shared-gate-open",
    "guest-workspace",
    "shared-startup-pending",
  );
  document.querySelector(".app-shell")?.classList.remove("app-start-hidden");
  if (guestMode) document.body.classList.add("shared-guest");
  else document.body.classList.remove("shared-guest");
  const breadcrumbTeam = document.querySelector(".breadcrumb-team");
  if (breadcrumbTeam) breadcrumbTeam.textContent = snapshot.name;
  $("#accountButton").textContent = initials(sharedDisplayName());
  $("#accountButton").title = guestMode
    ? "ゲストとして利用中 · メンバーログイン"
    : `${snapshot.name} · メンバー設定`;
  render();
  if (selectedEvent && $("#modalRoot .event-detail-modal")) {
    if (eventById(selectedEvent)) refreshDetail(selectedEvent);
    else closeModal();
  }
  if (shouldOfferLocalRecovery) setTimeout(offerLocalDataRecovery, 0);
  if (announce) notify("他のメンバーの変更を同期しました");
  if (!sharedRefreshTimer) {
    sharedRefreshTimer = setInterval(() => syncSharedState(true), 15000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") syncSharedState(true);
    });
  }
}
async function syncSharedState(silent = true, { force = false } = {}) {
  if (
    !SHARED_MODE ||
    !sharedTeam ||
    (!force && (sharedSavePending || document.querySelector("#modalRoot .modal")))
  )
    return;
  const previousRevision = Number(sharedTeam.revision) || 0;
  try {
    const snapshot = await window.MFCShared.loadTeam(sharedTeam.id);
    const membersChanged =
      JSON.stringify(snapshot.members || []) !==
      JSON.stringify(sharedTeam.members || []);
    if (
      force ||
      Number(snapshot.revision) !== previousRevision ||
      membersChanged
    )
      applySharedSnapshot(snapshot, !silent);
  } catch (error) {
    if (!window.MFCShared.getSession()?.access_token)
      showSharedAuthGate("セッションが切れました。再度ログインしてください。");
    else if (!silent)
      notify(`共有データを更新できませんでした: ${error.message}`);
  }
}
async function enterSharedWorkspace() {
  try {
    const snapshot = await window.MFCShared.ensureClub();
    applySharedSnapshot(snapshot);
    return true;
  } catch (error) {
    showSharedAuthGate(error.message, true);
    return false;
  }
}
async function initializeSharedMode() {
  $("#accountButton").onclick = openAccountPanel;
  if (!SHARED_MODE) return;
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const queryParams = new URLSearchParams(window.location.search);
  const recoveryToken = hashParams.get("access_token") || "";
  const recoveryTokenHash = queryParams.get("token_hash") || "";
  const recoveryType = hashParams.get("type") || queryParams.get("type") || "";
  if (recoveryType === "recovery") {
    if (recoveryToken) {
      showSharedAuthGate("", false, true, recoveryToken);
      return;
    }
    if (recoveryTokenHash && window.MFCShared.verifyRecoveryTokenHash) {
      try {
        const verified =
          await window.MFCShared.verifyRecoveryTokenHash(recoveryTokenHash);
        showSharedAuthGate("", false, true, verified.access_token);
        return;
      } catch (error) {
        showSharedAuthGate(
          error.message ||
            "再設定リンクが無効または期限切れです。ログイン画面から再設定メールをもう一度送信してください。",
        );
        return;
      }
    }
    showSharedAuthGate(
      "再設定リンクが無効または期限切れです。ログイン画面から再設定メールをもう一度送信してください。",
    );
    return;
  }
  if (!window.MFCShared.getSession()?.access_token) {
    showSharedAuthGate("メンバーとしてログインするか、ゲストとして続けてください。");
    return;
  }
  guestMode = window.MFCShared.isAnonymous();
  await enterSharedWorkspace();
}
async function openStateBackupsModal() {
  const teamId = sharedTeam?.id;
  if (!teamId) return notify("共有スペースに接続してからお試しください。");
  openModal(
    "データのバックアップ",
    "データ変更前の自動保存から復元できます。",
    '<div class="record-empty">バックアップを読み込んでいます…</div>',
    '<button class="btn btn-light" data-close>閉じる</button>',
  );
  try {
    const backups = await window.MFCShared.listStateBackups(teamId);
    if (!$("#modalRoot .modal")) return;
    const list = Array.isArray(backups) ? backups : [];
    $("#modalRoot .modal-body").innerHTML = list.length
      ? `<p class="backup-retention-note">共有データの変更前スナップショットを最大100件保存します。復元すると、現在の状態も自動でバックアップされます。</p><div class="backup-list">${list.map((backup) => `<article class="backup-row"><div><strong>${esc(fmtDate(backup.savedAt, { year: "numeric", month: "numeric", day: "numeric" }))} ${esc(fmtTime(backup.savedAt))}</strong><small>イベント${Number(backup.eventCount) || 0}件 · revision ${Number(backup.revision) || 0}</small></div><button class="btn btn-light btn-sm" type="button" data-select-backup="${esc(backup.id)}" data-backup-date="${esc(backup.savedAt)}" data-backup-events="${Number(backup.eventCount) || 0}">この時点に戻す</button></article>`).join("")}</div>`
      : '<div class="record-empty">まだバックアップはありません。今後、共有データを変更すると自動で保存されます。</div>';
    $$("[data-select-backup]").forEach((button) => {
      button.onclick = () => {
        const backupId = button.dataset.selectBackup;
        const savedAt = button.dataset.backupDate;
        const eventCount = button.dataset.backupEvents;
        openModal(
          "バックアップから復元",
          "選択した時点の共有データに置き換えます。",
          `<div class="shared-settings-copy"><p><strong>${esc(fmtDate(savedAt, { year: "numeric", month: "long", day: "numeric" }))} ${esc(fmtTime(savedAt))}</strong> の状態（イベント${esc(eventCount)}件）に戻します。</p><p>現在の状態も復元前に自動保存されます。復元後も、もう一度バックアップから戻せます。</p></div>`,
          '<button class="btn btn-light" data-close>キャンセル</button><button class="btn btn-primary" id="confirmBackupRestore">この状態に復元</button>',
        );
        $("#confirmBackupRestore").onclick = async () => {
          const confirmButton = $("#confirmBackupRestore");
          confirmButton.disabled = true;
          confirmButton.textContent = "復元しています…";
          try {
            await window.MFCShared.restoreStateBackup(teamId, backupId);
            const snapshot = await window.MFCShared.loadTeam(teamId);
            closeModal();
            applySharedSnapshot(snapshot);
            notify("共有データをバックアップ時点に復元しました");
          } catch (error) {
            confirmButton.disabled = false;
            confirmButton.textContent = "この状態に復元";
            notify(`復元に失敗しました: ${error.message}`);
          }
        };
      };
    });
  } catch (error) {
    if ($("#modalRoot .modal"))
      $("#modalRoot .modal-body").innerHTML = `<div class="shared-gate-alert"><strong>バックアップを読み込めませんでした</strong><p>${esc(error.message)}</p><small>データベースでバックアップ機能の移行が適用されているか確認してください。</small></div>`;
  }
}
function openAccountPanel() {
  if (guestMode) {
    openModal(
      "ゲストとして利用中",
      "MICKEY FOOTBALL CLUB · 共有データ",
      '<div class="shared-settings-copy"><p>ゲストでもイベントの作成・編集・参加登録ができ、変更はメンバー全員に共有されます。</p><p>自分の支払い情報やメールリマインドなど、個人向け機能を使う場合はメンバーとしてログインしてください。</p></div>',
      '<button class="btn btn-light" data-close>閉じる</button><button class="btn btn-primary" id="guestSwitchToAccount">メンバーとしてログイン</button>',
    );
    $("#guestSwitchToAccount").onclick = switchGuestToAccount;
    return;
  }
  if (!SHARED_MODE) {
    openModal(
      "共有モードの設定",
      "MICKEY FOOTBALL CLUBの共有データベース",
      '<div class="shared-settings-copy"><p>共有利用にはSupabase設定が必要です。</p><ol><li>READMEの共有設定手順を確認</li><li>supabase/schema.sqlとゲスト共有用SQLを実行</li><li>supabase-config.jsにProject URLとanon keyを設定</li></ol><p>現在のデータはこの端末のみに保存されています。</p></div>',
      '<button class="btn btn-light" data-close>閉じる</button>',
    );
    return;
  }
  openModal(
    "メンバーアカウント",
    sharedTeam?.name || TEAM_NAME,
    `<div class="shared-team-info"><p>メンバーとしてログイン中です。参加登録と自分の支払いを管理できます。</p><small>アカウント: ${esc(window.MFCShared.getSession()?.user?.email || "")}</small></div><label class="form-field shared-display-name-field"><span>表示名</span><input id="accountDisplayName" type="text" maxlength="40" value="${esc(sharedDisplayName())}" autocomplete="name" required><small>変更した表示名は、今後の参加登録などに使われます。</small></label><div id="accountProfileMessage" class="shared-profile-message" role="status" aria-live="polite"></div>`,
    '<button class="btn btn-light" data-close>閉じる</button><button class="btn btn-light" id="openStateBackups">データのバックアップ</button><button class="btn btn-primary" id="saveDisplayName">表示名を保存</button><button class="btn btn-soft" id="sharedLogout">ゲストに切り替える</button>',
  );
  $("#saveDisplayName").onclick = async () => {
    const input = $("#accountDisplayName");
    const button = $("#saveDisplayName");
    const message = $("#accountProfileMessage");
    const newName = input.value.trim();
    if (!newName) {
      message.textContent = "表示名を入力してください。";
      input.focus();
      return;
    }
    button.disabled = true;
    message.textContent = "保存しています…";
    try {
      const memberId = currentMemberId();
      const oldName = String(state.currentUser || sharedDisplayName()).trim();
      await window.MFCShared.updateDisplayName(newName);
      state.currentUser = newName;
      if (memberId) {
        for (const event of state.events) {
          for (const person of [...event.players, ...event.waitlist])
            if (person.userId === memberId) person.name = newName;
          if (oldName && oldName !== newName) {
            if (event.organizer === oldName) event.organizer = newName;
            for (const expense of Array.isArray(event.expenses) ? event.expenses : []) {
              if (expense && expense.payer === oldName) expense.payer = newName;
            }
            const allMatches = [
              ...(Array.isArray(event.results) ? event.results : []),
              ...(event.result && (!Array.isArray(event.results) || event.results[0] !== event.result)
                ? [event.result]
                : []),
            ];
            for (const match of allMatches) {
              for (const goal of Array.isArray(match?.goals) ? match.goals : []) {
                if (goal?.scorer === oldName) goal.scorer = newName;
                if (goal?.assist === oldName) goal.assist = newName;
              }
              for (const player of Array.isArray(match?.goalkeepers) ? match.goalkeepers : [])
                if (player?.name === oldName) player.name = newName;
              if (Array.isArray(match?.defenders)) {
                match.defenders = match.defenders.map((player) =>
                  typeof player === "string"
                    ? player === oldName ? newName : player
                    : player?.name === oldName ? { ...player, name: newName } : player,
                );
              }
            }
            for (const vote of Array.isArray(event.mvpVotes) ? event.mvpVotes : []) {
              if (!vote || typeof vote !== "object") continue;
              if (vote.voterId === memberId || (!vote.voterId && vote.voter === oldName)) {
                vote.voter = newName;
                vote.voterId = memberId;
              }
              if (vote.candidate === oldName) vote.candidate = newName;
            }
          }
        }
      }
      persist();
      $("#accountButton").textContent = initials(newName);
      $("#accountButton").title = `${sharedTeam?.name || TEAM_NAME} · メンバー設定`;
      render();
      message.textContent = "表示名を保存しました。";
      notify("表示名を更新しました");
    } catch (error) {
      message.textContent = `保存に失敗しました: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  };
  $("#openStateBackups").onclick = openStateBackupsModal;
  $("#sharedLogout").onclick = async () => {
    closeModal();
    await window.MFCShared.signOut();
    sharedTeam = null;
    guestMode = false;
    await activateGuestWorkspace(false);
  };
}

if (SHARED_MODE) {
  // Keep the app shell hidden until the saved auth session has been resolved.
  // In particular, do not flash the static placeholder avatar or stale local UI.
  document.body.classList.add("shared-startup-pending");
  if (window.MFCShared.getSession()?.access_token)
    showSharedAuthGate("共有スペースに接続しています…");
} else {
  document.querySelector(".app-shell")?.classList.remove("app-start-hidden");
  render();
}
initializeSharedMode();
