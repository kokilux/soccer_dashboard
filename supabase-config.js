/*
 * Shared database connection settings.
 * Copy the Project URL and anon/public key from your Supabase project settings.
 * The anon key is intended for browser use; never put a service_role key here.
 * Run supabase/schema.sql and enable Anonymous sign-ins in Supabase Auth
 * before enabling shared mode.
 *
 * Local development safeguard: on localhost / 127.0.0.1, shared mode is disabled
 * by default so local experiments use browser localStorage instead of writing to
 * the live production database. Append ?shared=1 or set
 * localStorage.setItem("mfc_use_prod_supabase", "1") to opt in locally.
 */
(() => {
  const host = String(window.location?.hostname || "").toLowerCase();
  const isLocalHost =
    host === "localhost" || host === "127.0.0.1" || host === "::1";
  let optInLocal = false;
  try {
    const params = new URLSearchParams(window.location?.search || "");
    optInLocal =
      params.get("shared") === "1" ||
      localStorage.getItem("mfc_use_prod_supabase") === "1";
  } catch {
    optInLocal = false;
  }

  window.MFC_SUPABASE_CONFIG =
    isLocalHost && !optInLocal
      ? { url: "", anonKey: "" }
      : {
          url: "https://osmmxfmzufaibuzlxhcq.supabase.co",
          anonKey: "sb_publishable_Mo03H_QbJLH8EVaCraRGpg_7k_WgGM-",
        };
})();
