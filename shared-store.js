/* Supabase Auth + RPC client. Application data is never stored in browser localStorage in shared mode. */
(() => {
  const config = window.MFC_SUPABASE_CONFIG || {};
  const sessionKey = "mfc_auth_session_v1";
  const teamKey = "mfc_active_team_v1";
  let session = readJson(sessionKey);
  let teamId = readItem(teamKey) || "";
  let team = null;
  let revision = 0;
  let refreshing = null;

  function readItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function readJson(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  }

  function isConfigured() {
    try {
      const url = new URL(String(config.url || ""));
      return url.protocol === "https:" && Boolean(config.anonKey);
    } catch {
      return false;
    }
  }

  function baseUrl() {
    return String(config.url).replace(/\/+$/, "");
  }

  function saveSession(value) {
    session = value;
    try {
      if (session?.access_token)
        localStorage.setItem(sessionKey, JSON.stringify(session));
      else localStorage.removeItem(sessionKey);
    } catch {
      // Storage unavailable; keep session in memory only.
    }
  }

  function authHeaders(token = "") {
    return {
      apikey: config.anonKey,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    };
  }

  async function readResponse(response) {
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text.slice(0, 300) };
    }
    if (!response.ok) {
      const error = new Error(
        payload.msg ||
          payload.message ||
          payload.error_description ||
          payload.error ||
          `共有データへの接続に失敗しました (${response.status})`,
      );
      error.status = response.status;
      error.code = payload.code || payload.error_code || "";
      throw error;
    }
    return payload;
  }

  async function authRequest(path, body) {
    const response = await fetch(`${baseUrl()}/auth/v1/${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(body),
    });
    return readResponse(response);
  }

  function isInvalidRefreshToken(error) {
    const code = String(error?.code || "").toLowerCase();
    const message = String(error?.message || "").toLowerCase();
    return (
      error?.status === 400 &&
      (["invalid_grant", "refresh_token_not_found", "invalid_refresh_token"].includes(code) ||
        /invalid refresh token|refresh token (was )?not found|refresh token has expired/.test(message))
    );
  }

  function latestStoredSession() {
    const stored = readJson(sessionKey);
    return stored?.access_token && stored?.refresh_token ? stored : null;
  }

  async function refreshSession() {
    if (!session?.refresh_token) throw new Error("再ログインしてください。");
    if (refreshing) return refreshing;

    const performRefresh = async () => {
      // Another tab may already have rotated this refresh token. Always prefer
      // the newest persisted token before calling Supabase (tokens are single-use).
      const latest = latestStoredSession();
      if (latest && latest.refresh_token !== session.refresh_token) {
        saveSession(latest);
        return latest;
      }

      const tokenBeingRefreshed = session.refresh_token;
      try {
        const value = await authRequest("token?grant_type=refresh_token", {
          refresh_token: tokenBeingRefreshed,
        });
        saveSession(value);
        return value;
      } catch (error) {
        // A concurrent tab may have completed refresh while this request was in
        // flight. Reuse its new session instead of treating this tab as logged out.
        const afterFailure = latestStoredSession();
        if (afterFailure && afterFailure.refresh_token !== tokenBeingRefreshed) {
          saveSession(afterFailure);
          return afterFailure;
        }
        // Network and server errors are transient. Keep the refresh token so the
        // next request can retry; only discard a token Auth explicitly rejects.
        if (isInvalidRefreshToken(error)) saveSession(null);
        throw error;
      }
    };

    const withCrossTabLock = async () => {
      if (navigator.locks?.request) {
        return navigator.locks.request("mfc-auth-session-refresh", performRefresh);
      }
      return performRefresh();
    };

    refreshing = withCrossTabLock().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function refreshIfExpiring() {
    if (!session?.access_token) throw new Error("ログインが必要です。");
    const expiresAt = Number(session.expires_at) || 0;
    if (expiresAt && expiresAt <= Math.floor(Date.now() / 1000) + 30)
      await refreshSession();
  }

  async function rpc(name, body, retry = true) {
    if (!session?.access_token) throw new Error("ログインが必要です。");
    if (retry) await refreshIfExpiring();
    const response = await fetch(`${baseUrl()}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: authHeaders(session.access_token),
      body: JSON.stringify(body),
    });
    if (response.status === 401 && retry) {
      await refreshSession();
      return rpc(name, body, false);
    }
    return readResponse(response);
  }

  async function signUp(email, password, displayName) {
    const value = await authRequest("signup", {
      email: email.trim(),
      password,
      data: { full_name: displayName.trim() },
    });
    if (value.access_token) saveSession(value);
    return value;
  }

  async function signIn(email, password) {
    const value = await authRequest("token?grant_type=password", {
      email: email.trim(),
      password,
    });
    saveSession(value);
    return value;
  }

  async function requestPasswordReset(
    email,
    redirectTo = window.location.origin + window.location.pathname,
  ) {
    const response = await fetch(`${baseUrl()}/auth/v1/recover`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ email: email.trim(), redirect_to: redirectTo }),
    });
    return readResponse(response);
  }

  async function verifyRecoveryTokenHash(tokenHash) {
    const value = await authRequest("verify", {
      token_hash: String(tokenHash || "").trim(),
      type: "recovery",
    });
    if (!value.access_token)
      throw new Error(
        "パスワード再設定リンクが無効または期限切れです。再設定メールをもう一度送信してください。",
      );
    return value;
  }

  async function updateDisplayName(displayName, retry = true) {
    if (!session?.access_token) throw new Error("メンバーログインが必要です。");
    if (retry) await refreshIfExpiring();
    const response = await fetch(`${baseUrl()}/auth/v1/user`, {
      method: "PUT",
      headers: authHeaders(session.access_token),
      body: JSON.stringify({ data: { full_name: displayName.trim() } }),
    });
    if (response.status === 401 && retry) {
      await refreshSession();
      return updateDisplayName(displayName, false);
    }
    const user = await readResponse(response);
    saveSession({ ...session, user: user.user || user });
    return user.user || user;
  }

  async function listStateBackups(activeTeamId) {
    return rpc("list_team_state_backups", { p_team_id: activeTeamId });
  }

  async function restoreStateBackup(activeTeamId, backupId, expectedRevision) {
    const body = {
      p_team_id: activeTeamId,
      p_backup_id: backupId,
    };
    if (expectedRevision !== undefined && expectedRevision !== null) {
      body.p_expected_revision = expectedRevision;
    }
    return rpc("restore_team_state_backup", body);
  }

  async function updatePassword(password, accessToken = session?.access_token) {
    if (!accessToken)
      throw new Error(
        "パスワード再設定リンクが無効です。再設定メールをもう一度送信してください。",
      );
    const response = await fetch(`${baseUrl()}/auth/v1/user`, {
      method: "PUT",
      headers: authHeaders(accessToken),
      body: JSON.stringify({ password }),
    });
    return readResponse(response);
  }

  async function signInAnonymously() {
    const value = await authRequest("signup", {
      data: { full_name: "ゲスト" },
    });
    if (!value.access_token)
      throw new Error("ゲストセッションを開始できませんでした。");
    saveSession(value);
    return value;
  }

  function isAnonymous() {
    return Boolean(
      session?.user?.is_anonymous ||
      session?.user?.app_metadata?.provider === "anonymous",
    );
  }

  async function signOut() {
    try {
      if (session?.access_token) {
        await fetch(`${baseUrl()}/auth/v1/logout`, {
          method: "POST",
          headers: authHeaders(session.access_token),
        });
      }
    } catch {
      // Clear local session even if the logout request fails.
    } finally {
      saveSession(null);
      team = null;
      teamId = "";
      revision = 0;
      try {
        localStorage.removeItem(teamKey);
      } catch {}
    }
  }

  function getSession() {
    return session;
  }

  function getActiveTeam() {
    return team;
  }

  async function ensureClub() {
    const value = await rpc("get_or_create_club", {});
    team = value;
    teamId = value.id;
    revision = Number(value.revision) || 0;
    try {
      localStorage.setItem(teamKey, teamId);
    } catch {}
    return value;
  }

  async function loadTeam() {
    return ensureClub();
  }

  async function saveTeamState(payload) {
    if (!teamId) throw new Error("共有チームが選択されていません。");
    const value = await rpc("save_team_state", {
      p_team_id: teamId,
      p_payload: payload,
      p_expected_revision: revision,
    });
    revision = Number(value.revision) || revision + 1;
    if (team) team.revision = revision;
    return { ...value, revision };
  }

  window.MFCShared = {
    isConfigured,
    getSession,
    getActiveTeam,
    signUp,
    signIn,
    requestPasswordReset,
    verifyRecoveryTokenHash,
    updatePassword,
    updateDisplayName,
    listStateBackups,
    restoreStateBackup,
    signInAnonymously,
    isAnonymous,
    signOut,
    ensureClub,
    loadTeam,
    saveTeamState,
  };
})();
