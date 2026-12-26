// =============================================================================
// EDUPUBLISH STUDIO — SUPABASE AUTH, PROTECTED ACCESS & SUPER ADMIN RBAC
// Uses Supabase Auth + Postgres RLS + Edge Function (`admin-control`)
// No privileged admin or database secret keys are ever stored in frontend code.
// =============================================================================

const SUPABASE_URL = "https://sryflxsgucmwnwzcltem.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_SJOpWiemkz9S4tvfULbMkw_kFUUWy_C";
const SUPABASE_PROJECT_REF = "sryflxsgucmwnwzcltem";
const ADMIN_CONTROL_FUNCTION = "admin-control";
const AUTH_REMEMBER_PREF_KEY = "EDUPUBLISH_AUTH_REMEMBER_V1";
const AUTH_UI_CACHE_KEY = "EDUPUBLISH_AUTH_UI_CACHE_V1";
const SUPABASE_SDK_FALLBACK_URL = "https://unpkg.com/@supabase/supabase-js@2";
const MIN_PASSWORD_LENGTH = 6;

let supabaseClientInstance = null;
let supabaseSdkWaitPromise = null;
let authCurrentUser = null;
let authSiteLockForAdmins = false;
let authCachedAdmins = [];
let authCachedSuperAdmin = null;
let authSignOutInProgress = false;
let authMonitorIntervalId = null;
let authListenersBound = false;
let authBootStarted = false;

// -----------------------------------------------------------------------------
// STORAGE ADAPTER ("Keep me signed in" vs Session-only persistence)
// -----------------------------------------------------------------------------
function getRememberPreference() {
  try {
    return localStorage.getItem(AUTH_REMEMBER_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

function setRememberPreference(remember) {
  try {
    localStorage.setItem(AUTH_REMEMBER_PREF_KEY, remember ? "1" : "0");
  } catch {
    // Ignore storage quota issues
  }
}

function createAdaptiveAuthStorage() {
  return {
    getItem(key) {
      try {
        const sVal = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
        if (sVal !== null && sVal !== undefined) return sVal;
      } catch {}
      try {
        return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      const target = getRememberPreference() ? localStorage : sessionStorage;
      const other = getRememberPreference() ? sessionStorage : localStorage;
      try {
        if (other) other.removeItem(key);
      } catch {}
      try {
        if (target) target.setItem(key, value);
      } catch {}
    },
    removeItem(key) {
      try {
        if (typeof localStorage !== "undefined") localStorage.removeItem(key);
      } catch {}
      try {
        if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key);
      } catch {}
    },
  };
}

function readAuthUiCache() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(AUTH_UI_CACHE_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeAuthUiCache(patch) {
  try {
    if (typeof localStorage === "undefined") return;
    const prev = readAuthUiCache() || {};
    const next = { ...prev, ...patch, updatedAt: Date.now() };
    localStorage.setItem(AUTH_UI_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage limits
  }
}

function clearAuthUiProfileCache() {
  try {
    if (typeof localStorage === "undefined") return;
    const prev = readAuthUiCache();
    if (!prev) return;
    localStorage.setItem(
      AUTH_UI_CACHE_KEY,
      JSON.stringify({ hasSuperAdmin: Boolean(prev.hasSuperAdmin), updatedAt: Date.now() }),
    );
  } catch {}
}

function readRawLocalSupabaseSession() {
  const tokenKey = `sb-${SUPABASE_PROJECT_REF}-auth-token`;
  for (const store of [
    typeof sessionStorage !== "undefined" ? sessionStorage : null,
    typeof localStorage !== "undefined" ? localStorage : null,
  ]) {
    if (!store) continue;
    try {
      const raw = store.getItem(tokenKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.access_token && parsed.user && parsed.user.id) {
        return parsed;
      }
    } catch {}
  }
  return null;
}

function withTimeout(promise, ms = 7000, label = "Request timed out") {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function getSupabaseFactorySync() {
  return (
    (typeof window !== "undefined" && window.supabase && typeof window.supabase.createClient === "function"
      ? window.supabase.createClient
      : null) ||
    (typeof globalThis !== "undefined" &&
    globalThis.supabase &&
    typeof globalThis.supabase.createClient === "function"
      ? globalThis.supabase.createClient
      : null)
  );
}

function ensureSupabaseSdkLoaded(timeoutMs = 7000) {
  if (getSupabaseFactorySync()) return Promise.resolve(true);
  if (supabaseSdkWaitPromise) return supabaseSdkWaitPromise;

  supabaseSdkWaitPromise = new Promise((resolve, reject) => {
    const start = Date.now();
    let fallbackInjected = false;

    const timer = setInterval(() => {
      if (getSupabaseFactorySync()) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      const elapsed = Date.now() - start;
      if (!fallbackInjected && elapsed >= 1800 && typeof document !== "undefined" && document.head) {
        fallbackInjected = true;
        const s = document.createElement("script");
        s.async = true;
        s.src = SUPABASE_SDK_FALLBACK_URL;
        document.head.appendChild(s);
      }
      if (elapsed >= timeoutMs) {
        clearInterval(timer);
        supabaseSdkWaitPromise = null;
        reject(new Error("Supabase JS SDK could not load within timeout. Please check your network."));
      }
    }, 40);
  });

  return supabaseSdkWaitPromise;
}

function getSupabaseClient() {
  if (supabaseClientInstance) return supabaseClientInstance;
  const factory = getSupabaseFactorySync();

  if (!factory) {
    throw new Error("Supabase JS SDK failed to load. Please check your internet connection and reload.");
  }

  supabaseClientInstance = factory(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: createAdaptiveAuthStorage(),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  return supabaseClientInstance;
}

async function getSupabaseClientAsync() {
  await ensureSupabaseSdkLoaded(8000);
  return getSupabaseClient();
}

// Reset cached client (useful in tests)
function resetSupabaseClientForTests() {
  supabaseClientInstance = null;
  supabaseSdkWaitPromise = null;
  authCurrentUser = null;
  authSiteLockForAdmins = false;
  authCachedAdmins = [];
  authCachedSuperAdmin = null;
}

// -----------------------------------------------------------------------------
// UTILITIES & SANITIZATION
// -----------------------------------------------------------------------------
function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function escapeAuthHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAuthDate(iso) {
  if (!iso) return "Never";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function generateStrongAdminPassword(len = 10) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$!";
  const arr = new Uint32Array(len);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * chars.length);
  }
  let out = "";
  for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
  return out;
}

function showAuthToast(message, type = "info") {
  if (typeof showToast === "function") {
    showToast(message, type);
    return;
  }
  const container = typeof document !== "undefined" ? document.getElementById("toast-container") : null;
  if (!container) return;
  const el = document.createElement("div");
  const bg =
    type === "error"
      ? "bg-rose-600 text-white"
      : type === "success"
      ? "bg-emerald-600 text-white"
      : "bg-slate-800 text-white";
  el.className = `${bg} px-4 py-2.5 rounded-xl shadow-lg text-xs font-bold pointer-events-auto`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// -----------------------------------------------------------------------------
// EDGE FUNCTION HELPER & FRIENDLY ERRORS
// -----------------------------------------------------------------------------
async function parseEdgeFunctionError(error, fallback = "Authentication service request failed.") {
  if (!error) return { message: fallback, code: null, status: null };
  let message = error.message || fallback;
  let code = null;
  let status = null;
  try {
    const ctx = error.context;
    if (ctx && typeof ctx.status === "number") {
      status = ctx.status;
    }
    if (ctx && typeof ctx.clone === "function") {
      const cloned = ctx.clone();
      const body = await cloned.json().catch(() => null);
      if (body && typeof body === "object") {
        if (body.error) message = String(body.error);
        if (body.code) code = String(body.code);
      }
    } else if (ctx && typeof ctx.json === "function") {
      const body = await ctx.json().catch(() => null);
      if (body && typeof body === "object") {
        if (body.error) message = String(body.error);
        if (body.code) code = String(body.code);
      }
    }
  } catch {
    // Keep base message
  }
  return { message, code, status };
}

async function invokeAdminControl(action, payload = {}, accessTokenOverride = null, timeoutMs = 10000) {
  const client = await getSupabaseClientAsync();
  const options = {
    body: { action, ...payload },
  };
  if (accessTokenOverride) {
    options.headers = { Authorization: `Bearer ${accessTokenOverride}` };
  }
  const { data, error } = await withTimeout(
    client.functions.invoke(ADMIN_CONTROL_FUNCTION, options),
    timeoutMs,
    `Supabase request "${action}" timed out. Please retry.`,
  );
  if (error) {
    const parsed = await parseEdgeFunctionError(error);
    const err = new Error(parsed.message);
    err.code = parsed.code;
    err.status = parsed.status;
    throw err;
  }
  if (!data || data.ok === false) {
    const err = new Error((data && data.error) || `Action "${action}" failed.`);
    err.code = (data && data.code) || null;
    throw err;
  }
  return data;
}

async function fetchBootstrapStatusFast(timeoutMs = 5500) {
  // If mock or SDK is already available, use functions.invoke when offline tests mock it
  if (typeof fetch !== "function" || getSupabaseFactorySync()) {
    try {
      const res = await invokeAdminControl("bootstrap-status", {}, null, timeoutMs);
      const hasSa = Boolean(res.hasSuperAdmin);
      writeAuthUiCache({ hasSuperAdmin: hasSa });
      return hasSa;
    } catch (err) {
      if (typeof fetch !== "function") throw err;
    }
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/${ADMIN_CONTROL_FUNCTION}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "bootstrap-status" }),
      signal: controller ? controller.signal : undefined,
    });
    const body = await resp.json().catch(() => null);
    if (!resp.ok || !body || body.ok === false) {
      throw new Error((body && body.error) || `Auth service status ${resp.status}`);
    }
    const hasSa = Boolean(body.hasSuperAdmin);
    writeAuthUiCache({ hasSuperAdmin: hasSa });
    return hasSa;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mapSupabaseLoginErrorMessage(rawMessage) {
  const msg = String(rawMessage || "");
  if (/banned/i.test(msg)) {
    return "Your admin account has been disabled by Super Admin.";
  }
  if (/invalid login credentials/i.test(msg)) {
    return "Incorrect email or password.";
  }
  if (/email not confirmed/i.test(msg)) {
    return "Email is not verified yet. Ask Super Admin to recreate/verify your account.";
  }
  return msg || "Sign in failed. Please check your credentials.";
}

// -----------------------------------------------------------------------------
// SUPABASE AUTH & RBAC API (Also exported cleanly on window for verification)
// -----------------------------------------------------------------------------
async function hasAnySuperAdmin() {
  if (getSupabaseFactorySync()) {
    const res = await invokeAdminControl("bootstrap-status");
    const hasSa = Boolean(res.hasSuperAdmin);
    writeAuthUiCache({ hasSuperAdmin: hasSa });
    return hasSa;
  }
  return fetchBootstrapStatusFast();
}

async function setupInitialSuperAdmin({ name, email, password }) {
  const cleanName = String(name || "").trim();
  const cleanEmail = normalizeEmail(email);
  const rawPass = String(password || "");
  if (!cleanName) throw new Error("Please enter Super Admin name.");
  if (!isValidEmail(cleanEmail)) throw new Error("Please enter a valid email address.");
  if (rawPass.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const bootstrapRes = await invokeAdminControl("bootstrap-superadmin", {
    name: cleanName,
    email: cleanEmail,
    password: rawPass,
  }, null, 15000);

  // Immediately sign in using real Supabase Auth session
  setRememberPreference(true);
  const client = await getSupabaseClientAsync();
  const { data: signInData, error: signInErr } = await withTimeout(
    client.auth.signInWithPassword({
      email: cleanEmail,
      password: rawPass,
    }),
    12000,
    "Login timed out. Please sign in manually.",
  );

  if (signInErr || !signInData?.session) {
    throw new Error(signInErr?.message || "Super Admin created, but automatic login failed. Please sign in manually.");
  }

  const statusRes = await invokeAdminControl(
    "session-status",
    { recordLogin: true },
    signInData.session.access_token,
    10000,
  );
  authCurrentUser = statusRes.profile || bootstrapRes.user;
  authSiteLockForAdmins = Boolean(statusRes.siteLockForAdmins);
  writeAuthUiCache({
    hasSuperAdmin: true,
    profile: authCurrentUser,
    siteLockForAdmins: authSiteLockForAdmins,
  });
  return authCurrentUser;
}

async function authenticateUserLogin(email, password, rememberMe = true) {
  const cleanEmail = normalizeEmail(email);
  const rawPass = String(password || "");
  if (!isValidEmail(cleanEmail) || !rawPass) {
    return { ok: false, error: "Please enter a valid email and password." };
  }

  setRememberPreference(Boolean(rememberMe));
  const client = await getSupabaseClientAsync();
  const { data, error } = await withTimeout(
    client.auth.signInWithPassword({
      email: cleanEmail,
      password: rawPass,
    }),
    12000,
    "Supabase sign-in timed out. Please try again.",
  );

  if (error || !data?.session) {
    return { ok: false, error: mapSupabaseLoginErrorMessage(error?.message) };
  }

  try {
    const statusRes = await invokeAdminControl(
      "session-status",
      { recordLogin: true },
      data.session.access_token,
      10000,
    );
    authCurrentUser = statusRes.profile;
    authSiteLockForAdmins = Boolean(statusRes.siteLockForAdmins);
    writeAuthUiCache({
      hasSuperAdmin: true,
      profile: authCurrentUser,
      siteLockForAdmins: authSiteLockForAdmins,
    });
    return { ok: true, user: statusRes.profile };
  } catch (err) {
    await safeLocalSignOut();
    return { ok: false, error: err.message || "Access denied." };
  }
}

async function getValidatedCurrentUser(options = {}) {
  const client = await getSupabaseClientAsync();
  const { data, error } = await client.auth.getSession();
  if (error || !data?.session?.access_token) {
    authCurrentUser = null;
    clearAuthUiProfileCache();
    return { valid: false, reason: null };
  }

  try {
    const statusRes = await invokeAdminControl(
      "session-status",
      { recordLogin: Boolean(options.recordLogin) },
      data.session.access_token,
      7000,
    );
    if (!statusRes.allowed || !statusRes.profile) {
      await safeLocalSignOut();
      return { valid: false, reason: "Access revoked." };
    }
    authCurrentUser = statusRes.profile;
    authSiteLockForAdmins = Boolean(statusRes.siteLockForAdmins);
    writeAuthUiCache({
      hasSuperAdmin: true,
      profile: authCurrentUser,
      siteLockForAdmins: authSiteLockForAdmins,
    });
    return {
      valid: true,
      user: statusRes.profile,
      siteLockForAdmins: authSiteLockForAdmins,
    };
  } catch (err) {
    if (err.status === 401 || err.status === 403 || err.code === "ACCOUNT_DISABLED" || err.code === "SITE_LOCKED" || err.code === "NO_PROFILE") {
      await safeLocalSignOut();
      return { valid: false, reason: err.message };
    }
    return { valid: false, reason: err.message, transient: true };
  }
}

async function safeLocalSignOut() {
  authSignOutInProgress = true;
  clearAuthUiProfileCache();
  try {
    if (getSupabaseFactorySync()) {
      const client = getSupabaseClient();
      await client.auth.signOut({ scope: "local" }).catch(() => client.auth.signOut());
    }
    const tokenKey = `sb-${SUPABASE_PROJECT_REF}-auth-token`;
    try { if (typeof localStorage !== "undefined") localStorage.removeItem(tokenKey); } catch {}
    try { if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(tokenKey); } catch {}
  } catch {
    // Ignore cleanup errors
  } finally {
    authCurrentUser = null;
    authCachedAdmins = [];
    authCachedSuperAdmin = null;
    setTimeout(() => {
      authSignOutInProgress = false;
    }, 50);
  }
}

function assertSuperAdminCaller() {
  if (!authCurrentUser || authCurrentUser.role !== "superadmin") {
    throw new Error("Unauthorized: Only Super Admin can perform this action.");
  }
}

async function superAdminFetchRoster() {
  assertSuperAdminCaller();
  const res = await invokeAdminControl("list-admins");
  authCachedAdmins = Array.isArray(res.admins) ? res.admins : [];
  authCachedSuperAdmin = res.superAdmin || authCurrentUser;
  authSiteLockForAdmins = Boolean(res.siteLockForAdmins);
  return res;
}

async function superAdminAddAdmin({ name, email, password, active = true }) {
  assertSuperAdminCaller();
  const cleanName = String(name || "").trim();
  const cleanEmail = normalizeEmail(email);
  const rawPass = String(password || "");
  if (!cleanName) throw new Error("Admin name is required.");
  if (!isValidEmail(cleanEmail)) throw new Error("Valid admin email is required.");
  if (rawPass.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const res = await invokeAdminControl("add-admin", {
    name: cleanName,
    email: cleanEmail,
    password: rawPass,
    status: active ? "active" : "disabled",
  });
  return res.admin;
}

async function superAdminToggleAdminStatus(adminId) {
  assertSuperAdminCaller();
  const existing = authCachedAdmins.find((a) => a.id === adminId);
  const nextStatus = existing && existing.status === "disabled" ? "active" : "disabled";
  const res = await invokeAdminControl("toggle-status", {
    id: adminId,
    status: nextStatus,
  });
  return res.admin;
}

async function superAdminUpdateAdminAccount(adminId, { name, email, newPassword }) {
  assertSuperAdminCaller();
  const cleanName = String(name || "").trim();
  const cleanEmail = normalizeEmail(email);
  if (!cleanName) throw new Error("Name cannot be empty.");
  if (!isValidEmail(cleanEmail)) throw new Error("Invalid email address.");
  if (newPassword && String(newPassword).length < MIN_PASSWORD_LENGTH) {
    throw new Error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const payload = { id: adminId, name: cleanName, email: cleanEmail };
  if (newPassword) payload.password = String(newPassword);
  const res = await invokeAdminControl("update-admin", payload);
  return res.admin;
}

async function superAdminDeleteAdmin(adminId) {
  assertSuperAdminCaller();
  await invokeAdminControl("delete-admin", { id: adminId });
}

async function superAdminSetSiteLock(locked) {
  assertSuperAdminCaller();
  const res = await invokeAdminControl("set-site-lock", { locked: Boolean(locked) });
  authSiteLockForAdmins = Boolean(res.siteLockForAdmins);
  writeAuthUiCache({ siteLockForAdmins: authSiteLockForAdmins });
  return authSiteLockForAdmins;
}

async function superAdminUpdateSelf({ name, email, newPassword }) {
  assertSuperAdminCaller();
  const cleanName = String(name || "").trim();
  const cleanEmail = normalizeEmail(email);
  if (!cleanName) throw new Error("Name cannot be empty.");
  if (!isValidEmail(cleanEmail)) throw new Error("Valid email address is required.");
  if (newPassword && String(newPassword).length < MIN_PASSWORD_LENGTH) {
    throw new Error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const payload = { name: cleanName, email: cleanEmail };
  if (newPassword) payload.password = String(newPassword);
  const res = await invokeAdminControl("update-self", payload);
  authCurrentUser = res.superAdmin;
  authCachedSuperAdmin = res.superAdmin;
  writeAuthUiCache({ profile: authCurrentUser, hasSuperAdmin: true });

  // Refresh browser JWT so updated email/metadata stay in sync
  try {
    const client = await getSupabaseClientAsync();
    await client.auth.refreshSession();
  } catch {}
  return res.superAdmin;
}

async function updateOwnAccountPassword(currentPassword, newPassword) {
  if (!authCurrentUser) throw new Error("Session expired. Please sign in again.");
  const curPass = String(currentPassword || "");
  const nextPass = String(newPassword || "");
  if (!curPass) throw new Error("Please enter your current password.");
  if (nextPass.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const client = await getSupabaseClientAsync();
  // Verify current password against Supabase Auth before updating
  const { error: verifyErr } = await client.auth.signInWithPassword({
    email: authCurrentUser.email,
    password: curPass,
  });
  if (verifyErr) {
    throw new Error("Current password is incorrect.");
  }

  const { error: updateErr } = await client.auth.updateUser({
    password: nextPass,
  });
  if (updateErr) {
    throw new Error(updateErr.message || "Could not update password.");
  }
}

function buildAuthBackupSnapshot() {
  return JSON.stringify(
    {
      provider: "supabase",
      exportedAt: new Date().toISOString(),
      superAdmin: authCachedSuperAdmin
        ? {
            name: authCachedSuperAdmin.name,
            email: authCachedSuperAdmin.email,
            role: "superadmin",
          }
        : null,
      admins: authCachedAdmins.map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        status: a.status,
        created_at: a.created_at,
        last_login_at: a.last_login_at,
      })),
      siteLockForAdmins: authSiteLockForAdmins,
    },
    null,
    2,
  );
}

async function restoreAuthBackupSnapshot(jsonText) {
  assertSuperAdminCaller();
  const parsed = JSON.parse(String(jsonText || ""));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid backup JSON file.");
  }

  if (typeof parsed.siteLockForAdmins === "boolean") {
    await superAdminSetSiteLock(parsed.siteLockForAdmins);
  } else if (parsed.settings && typeof parsed.settings.siteLockForAdmins === "boolean") {
    await superAdminSetSiteLock(parsed.settings.siteLockForAdmins);
  }

  await superAdminFetchRoster();
  let updatedCount = 0;
  let skippedNew = 0;
  const incomingAdmins = Array.isArray(parsed.admins) ? parsed.admins : [];

  for (const item of incomingAdmins) {
    const email = normalizeEmail(item?.email);
    if (!email) continue;
    const match = authCachedAdmins.find((a) => normalizeEmail(a.email) === email);
    const desiredStatus = item.status === "disabled" ? "disabled" : "active";
    if (match) {
      if (match.status !== desiredStatus) {
        await invokeAdminControl("toggle-status", { id: match.id, status: desiredStatus });
        updatedCount++;
      }
    } else if (item.password && String(item.password).length >= MIN_PASSWORD_LENGTH) {
      await invokeAdminControl("add-admin", {
        name: String(item.name || email.split("@")[0]),
        email,
        password: String(item.password),
        status: desiredStatus,
      });
      updatedCount++;
    } else {
      skippedNew++;
    }
  }

  return { updatedCount, skippedNew };
}

// -----------------------------------------------------------------------------
// DOM UI CONTROLLER & ACCESS GATE
// -----------------------------------------------------------------------------
function hideCheckingBanner() {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
  document.getElementById("auth-checking-banner")?.classList.add("hidden");
}

function showCheckingBanner() {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
  document.getElementById("auth-checking-banner")?.classList.remove("hidden");
}

function showAuthError(msg) {
  const banner = document.getElementById("auth-error-banner");
  const textEl = document.getElementById("auth-error-text");
  if (!banner || !textEl) return;
  if (!msg) {
    banner.classList.add("hidden");
    textEl.textContent = "";
    return;
  }
  textEl.textContent = msg;
  banner.classList.remove("hidden");
}

function setAuthFormBusy(formId, busy, busyLabel) {
  const form = document.getElementById(formId);
  if (!form) return;
  const btn = form.querySelector('button[type="submit"]');
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add("opacity-70", "cursor-wait");
    if (busyLabel) btn.innerHTML = `<span>⏳ ${escapeAuthHtml(busyLabel)}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove("opacity-70", "cursor-wait");
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
  }
}

function lockWebsiteToLoginScreen(mode = "login", optionalErrorMsg = "", hasSuperAdminKnown = true) {
  const gate = document.getElementById("auth-login-gate");
  const setupForm = document.getElementById("form-superadmin-setup");
  const loginForm = document.getElementById("form-auth-login");
  const switchWrap = document.getElementById("wrap-switch-to-setup");
  const titleEl = document.getElementById("auth-card-title");
  const subEl = document.getElementById("auth-card-subtitle");

  hideCheckingBanner();
  document.body.classList.add("auth-locked");
  document.getElementById("superadmin-modal")?.classList.add("hidden");
  document.getElementById("admin-profile-modal")?.classList.add("hidden");
  gate?.classList.remove("hidden");

  if (mode === "setup") {
    setupForm?.classList.remove("hidden");
    loginForm?.classList.add("hidden");
    if (titleEl) titleEl.textContent = "👑 First-Time Super Admin Setup";
    if (subEl) {
      subEl.textContent =
        "Create your master Super Admin login in Supabase Auth. Once created, you can add and control Admin accounts.";
    }
  } else {
    setupForm?.classList.add("hidden");
    loginForm?.classList.remove("hidden");
    if (switchWrap) {
      if (hasSuperAdminKnown === false) {
        switchWrap.classList.remove("hidden");
      } else {
        switchWrap.classList.add("hidden");
      }
    }
    if (titleEl) titleEl.textContent = "Admin & Studio Sign In";
    if (subEl) {
      subEl.textContent = "Sign in with your Supabase-verified email and password to access EduPublish Studio.";
    }
  }

  showAuthError(optionalErrorMsg);
}

function unlockWebsiteForUser(user) {
  authCurrentUser = user;
  const gate = document.getElementById("auth-login-gate");
  gate?.classList.add("hidden");
  document.body.classList.remove("auth-locked");
  showAuthError("");

  const roleBadge = document.getElementById("auth-header-role-badge");
  const userNameEl = document.getElementById("auth-header-user-name");
  const saBtn = document.getElementById("btn-open-superadmin-panel");

  if (userNameEl) userNameEl.textContent = user.name || user.email;
  if (roleBadge) {
    if (user.role === "superadmin") {
      roleBadge.textContent = "SUPER ADMIN";
      roleBadge.className =
        "px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-extrabold uppercase tracking-wider border border-amber-400/30";
    } else {
      roleBadge.textContent = "ADMIN";
      roleBadge.className =
        "px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-extrabold uppercase tracking-wider border border-emerald-400/30";
    }
  }

  if (saBtn) {
    if (user.role === "superadmin") {
      saBtn.classList.remove("hidden");
      saBtn.classList.add("inline-flex");
      superAdminFetchRoster()
        .then(() => updateSuperAdminCountBadge())
        .catch(() => {});
    } else {
      saBtn.classList.add("hidden");
      saBtn.classList.remove("inline-flex");
    }
  }

  startSessionMonitor();
}

function updateSuperAdminCountBadge() {
  const saCountBadge = document.getElementById("badge-superadmin-admin-count");
  if (!saCountBadge) return;
  const activeCount = authCachedAdmins.filter((a) => a.status === "active").length;
  saCountBadge.textContent = `${activeCount}/${authCachedAdmins.length}`;
}

function stopSessionMonitor() {
  if (authMonitorIntervalId) {
    clearInterval(authMonitorIntervalId);
    authMonitorIntervalId = null;
  }
}

function startSessionMonitor() {
  stopSessionMonitor();
  if (typeof window === "undefined") return;
  authMonitorIntervalId = setInterval(async () => {
    if (!authCurrentUser || (typeof document !== "undefined" && document.hidden)) return;
    const status = await getValidatedCurrentUser({ recordLogin: false });
    if (!status.valid && !status.transient) {
      stopSessionMonitor();
      lockWebsiteToLoginScreen("login", status.reason || "Session ended. Please sign in again.", true);
    }
  }, 60000);
}

// -----------------------------------------------------------------------------
// SUPER ADMIN DASHBOARD RENDERING
// -----------------------------------------------------------------------------
function renderSuperAdminDashboard() {
  const totalEl = document.getElementById("sa-stat-total");
  const activeEl = document.getElementById("sa-stat-active");
  const disabledEl = document.getElementById("sa-stat-disabled");
  const lockCheckbox = document.getElementById("sa-toggle-site-lock");
  const lockStatusText = document.getElementById("sa-site-lock-status");
  const selfNameInput = document.getElementById("sa-self-name");
  const selfEmailInput = document.getElementById("sa-self-email");
  const listContainer = document.getElementById("sa-admins-list");
  const searchInput = document.getElementById("sa-search-admins");

  const admins = authCachedAdmins || [];
  const total = admins.length;
  const active = admins.filter((a) => a.status === "active").length;
  const disabled = total - active;

  if (totalEl) totalEl.textContent = String(total);
  if (activeEl) activeEl.textContent = String(active);
  if (disabledEl) disabledEl.textContent = String(disabled);
  updateSuperAdminCountBadge();

  if (lockCheckbox) lockCheckbox.checked = authSiteLockForAdmins;
  if (lockStatusText) {
    lockStatusText.textContent = authSiteLockForAdmins
      ? "LOCKED — Non-Super Admin logins paused"
      : "Unlocked — Active Admins Allowed";
    lockStatusText.className = authSiteLockForAdmins
      ? "text-[11px] font-bold text-rose-400"
      : "text-[11px] font-bold text-emerald-400";
  }

  const selfUser = authCachedSuperAdmin || authCurrentUser;
  if (selfNameInput && selfUser) selfNameInput.value = selfUser.name || "";
  if (selfEmailInput && selfUser) selfEmailInput.value = selfUser.email || "";

  if (!listContainer) return;
  const query = String(searchInput?.value || "").trim().toLowerCase();
  const filtered = admins.filter(
    (a) =>
      !query ||
      String(a.name || "").toLowerCase().includes(query) ||
      String(a.email || "").toLowerCase().includes(query),
  );

  if (filtered.length === 0) {
    listContainer.innerHTML = `
      <div class="text-center py-10 px-4 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/70">
        <div class="text-2xl mb-1.5">👥</div>
        <div class="text-xs font-bold text-slate-700">${admins.length === 0 ? "No Admins Created Yet" : "No Matching Admins Found"}</div>
        <p class="text-[11px] text-slate-500 mt-1">${
          admins.length === 0
            ? 'Use the "Add New Admin" form on the left to issue Supabase email & password credentials.'
            : "Try a different search keyword."
        }</p>
      </div>`;
    return;
  }

  listContainer.innerHTML = filtered
    .map((adm) => {
      const isActive = adm.status === "active";
      const badgeCls = isActive
        ? "bg-emerald-100 text-emerald-800 border-emerald-200"
        : "bg-rose-100 text-rose-800 border-rose-200";
      const badgeLabel = isActive ? "✅ Active" : "⛔ Disabled";
      const toggleBtnCls = isActive
        ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200"
        : "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600";
      const toggleBtnLabel = isActive ? "⏸ Disable Access" : "▶ Enable Access";

      return `
      <div class="border border-slate-200 rounded-xl p-3 bg-slate-50/60 hover:bg-white transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-extrabold text-slate-900 truncate">${escapeAuthHtml(adm.name)}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeCls}">${badgeLabel}</span>
            <span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-bold border border-indigo-200">All 4 PDF Studios</span>
          </div>
          <div class="text-[11px] font-mono text-slate-600 mt-0.5 truncate select-text">${escapeAuthHtml(adm.email)}</div>
          <div class="text-[10px] text-slate-400 mt-1 flex items-center gap-3 flex-wrap">
            <span>Created: ${escapeAuthHtml(formatAuthDate(adm.created_at))}</span>
            <span>Last Login: ${escapeAuthHtml(formatAuthDate(adm.last_login_at))}</span>
          </div>
        </div>
        <div class="flex items-center gap-1.5 flex-shrink-0">
          <button type="button" data-sa-action="toggle" data-admin-id="${escapeAuthHtml(adm.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${toggleBtnCls}">
            ${toggleBtnLabel}
          </button>
          <button type="button" data-sa-action="edit" data-admin-id="${escapeAuthHtml(adm.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition cursor-pointer" title="Edit email or reset password">
            ✏️ Edit
          </button>
          <button type="button" data-sa-action="delete" data-admin-id="${escapeAuthHtml(adm.id)}" class="px-2 py-1.5 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer" title="Delete admin">
            🗑️
          </button>
        </div>
      </div>`;
    })
    .join("");
}

async function openSuperAdminModal() {
  if (!authCurrentUser || authCurrentUser.role !== "superadmin") {
    showAuthToast("Only Super Admin can access Control Center.", "error");
    return;
  }
  const modal = document.getElementById("superadmin-modal");
  modal?.classList.remove("hidden");
  renderSuperAdminDashboard();
  try {
    await superAdminFetchRoster();
    renderSuperAdminDashboard();
  } catch (err) {
    showAuthToast(err.message || "Failed to load admin list from Supabase.", "error");
  }
}

function closeSuperAdminModal() {
  document.getElementById("sa-edit-admin-modal")?.classList.add("hidden");
  document.getElementById("superadmin-modal")?.classList.add("hidden");
}

function openAccountProfileModal() {
  if (!authCurrentUser) return;
  const nameEl = document.getElementById("profile-display-name");
  const emailEl = document.getElementById("profile-display-email");
  const roleEl = document.getElementById("profile-display-role");
  if (nameEl) nameEl.textContent = authCurrentUser.name;
  if (emailEl) emailEl.textContent = authCurrentUser.email;
  if (roleEl) {
    roleEl.textContent = authCurrentUser.role === "superadmin" ? "SUPER ADMIN" : "AUTHORIZED ADMIN";
    roleEl.className =
      authCurrentUser.role === "superadmin"
        ? "mt-1 inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-800"
        : "mt-1 inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-100 text-indigo-700";
  }
  document.getElementById("form-own-password-update")?.reset();
  document.getElementById("admin-profile-modal")?.classList.remove("hidden");
}

function bindAuthUIListeners() {
  // Password eye toggles
  document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-toggle-password");
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      input.type = input.type === "password" ? "text" : "password";
    });
  });

  // Toggle between First-Time Setup & Sign In (when allowed)
  document.getElementById("btn-switch-to-setup")?.addEventListener("click", () => {
    lockWebsiteToLoginScreen("setup", "", false);
  });
  document.getElementById("btn-back-to-login")?.addEventListener("click", () => {
    lockWebsiteToLoginScreen("login", "", false);
  });

  // 1. First-Time Super Admin Setup Submit
  document.getElementById("form-superadmin-setup")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("");
    const name = document.getElementById("setup-sa-name")?.value || "";
    const email = document.getElementById("setup-sa-email")?.value || "";
    const pass = document.getElementById("setup-sa-password")?.value || "";
    const confirmPass = document.getElementById("setup-sa-confirm")?.value || "";

    if (pass !== confirmPass) {
      showAuthError("Passwords do not match. Please enter the same password twice.");
      return;
    }

    setAuthFormBusy("form-superadmin-setup", true, "Creating Super Admin...");
    try {
      const user = await setupInitialSuperAdmin({ name, email, password: pass });
      e.target.reset();
      unlockWebsiteForUser(user);
      showAuthToast(`Super Admin Created in Supabase! Welcome, ${user.name}`, "success");
    } catch (err) {
      showAuthError(err.message || "Failed to initialize Super Admin.");
    } finally {
      setAuthFormBusy("form-superadmin-setup", false);
    }
  });

  // 2. Standard Login Submit
  document.getElementById("form-auth-login")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showAuthError("");
    const email = document.getElementById("login-email")?.value || "";
    const password = document.getElementById("login-password")?.value || "";
    const remember = document.getElementById("login-remember")?.checked ?? true;

    setAuthFormBusy("form-auth-login", true, "Signing In...");
    try {
      const res = await authenticateUserLogin(email, password, remember);
      if (!res.ok) {
        showAuthError(res.error || "Sign in failed.");
        return;
      }
      e.target.reset();
      const remCheck = document.getElementById("login-remember");
      if (remCheck) remCheck.checked = remember;
      unlockWebsiteForUser(res.user);
      showAuthToast(`Welcome back, ${res.user.name}!`, "success");
    } catch (err) {
      showAuthError(err.message || "Unable to complete sign in.");
    } finally {
      setAuthFormBusy("form-auth-login", false);
    }
  });

  // 3. Logout Button
  document.getElementById("btn-auth-logout")?.addEventListener("click", async () => {
    stopSessionMonitor();
    await safeLocalSignOut();
    lockWebsiteToLoginScreen("login");
    showAuthToast("Signed out securely.", "info");
  });

  // 4. Super Admin Panel Open / Close
  document.getElementById("btn-open-superadmin-panel")?.addEventListener("click", openSuperAdminModal);
  document.getElementById("btn-close-superadmin-modal")?.addEventListener("click", closeSuperAdminModal);

  // 5. Account Profile Modal Open / Close & Own Password Update
  document.getElementById("btn-open-account-profile")?.addEventListener("click", openAccountProfileModal);
  document.getElementById("btn-close-profile-modal")?.addEventListener("click", () => {
    document.getElementById("admin-profile-modal")?.classList.add("hidden");
  });
  document.getElementById("form-own-password-update")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const curPass = document.getElementById("profile-current-pass")?.value || "";
    const newPass = document.getElementById("profile-new-pass")?.value || "";
    setAuthFormBusy("form-own-password-update", true, "Updating...");
    try {
      await updateOwnAccountPassword(curPass, newPass);
      document.getElementById("admin-profile-modal")?.classList.add("hidden");
      showAuthToast("Your password has been updated successfully!", "success");
    } catch (err) {
      showAuthToast(err.message, "error");
    } finally {
      setAuthFormBusy("form-own-password-update", false);
    }
  });

  // 6. Generate Random Strong Password
  document.getElementById("btn-sa-gen-pass")?.addEventListener("click", () => {
    const passInput = document.getElementById("sa-input-password");
    if (passInput) {
      passInput.value = generateStrongAdminPassword(10);
      passInput.select?.();
    }
  });

  // 7. Create New Admin Form
  document.getElementById("form-sa-add-admin")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("sa-input-name")?.value || "";
    const email = document.getElementById("sa-input-email")?.value || "";
    const password = document.getElementById("sa-input-password")?.value || "";
    const active = (document.getElementById("sa-input-status")?.value || "active") === "active";

    setAuthFormBusy("form-sa-add-admin", true, "Creating Admin...");
    try {
      const created = await superAdminAddAdmin({ name, email, password, active });
      e.target.reset();
      await superAdminFetchRoster();
      renderSuperAdminDashboard();
      showAuthToast(`Admin "${created.name}" created in Supabase (${created.status}).`, "success");
    } catch (err) {
      showAuthToast(err.message, "error");
    } finally {
      setAuthFormBusy("form-sa-add-admin", false);
    }
  });

  // 8. Admin Directory Search & Action Delegation
  document.getElementById("sa-search-admins")?.addEventListener("input", renderSuperAdminDashboard);
  document.getElementById("sa-admins-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-sa-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-sa-action");
    const adminId = btn.getAttribute("data-admin-id");
    if (!adminId) return;

    try {
      if (action === "toggle") {
        btn.disabled = true;
        const updated = await superAdminToggleAdminStatus(adminId);
        await superAdminFetchRoster();
        renderSuperAdminDashboard();
        showAuthToast(
          `${updated.name} access is now ${updated.status === "active" ? "ACTIVE" : "DISABLED"}.`,
          updated.status === "active" ? "success" : "info",
        );
      } else if (action === "edit") {
        const adm = authCachedAdmins.find((a) => a.id === adminId);
        if (!adm) return;
        document.getElementById("sa-edit-id").value = adm.id;
        document.getElementById("sa-edit-name").value = adm.name;
        document.getElementById("sa-edit-email").value = adm.email;
        document.getElementById("sa-edit-password").value = "";
        document.getElementById("sa-edit-admin-modal")?.classList.remove("hidden");
      } else if (action === "delete") {
        const adm = authCachedAdmins.find((a) => a.id === adminId);
        const label = adm ? `${adm.name} (${adm.email})` : "this admin";
        if (typeof confirm === "function" && !confirm(`Permanently remove admin ${label}?`)) return;
        btn.disabled = true;
        await superAdminDeleteAdmin(adminId);
        await superAdminFetchRoster();
        renderSuperAdminDashboard();
        showAuthToast("Admin account permanently deleted from Supabase.", "info");
      }
    } catch (err) {
      btn.disabled = false;
      showAuthToast(err.message, "error");
    }
  });

  // 9. Edit Admin Credentials Save / Cancel
  document.getElementById("btn-sa-cancel-edit")?.addEventListener("click", () => {
    document.getElementById("sa-edit-admin-modal")?.classList.add("hidden");
  });
  document.getElementById("form-sa-edit-admin")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("sa-edit-id")?.value || "";
    const name = document.getElementById("sa-edit-name")?.value || "";
    const email = document.getElementById("sa-edit-email")?.value || "";
    const newPassword = document.getElementById("sa-edit-password")?.value || "";

    setAuthFormBusy("form-sa-edit-admin", true, "Saving...");
    try {
      const updated = await superAdminUpdateAdminAccount(id, { name, email, newPassword });
      document.getElementById("sa-edit-admin-modal")?.classList.add("hidden");
      await superAdminFetchRoster();
      renderSuperAdminDashboard();
      showAuthToast(`Updated credentials for ${updated.name}.`, "success");
    } catch (err) {
      showAuthToast(err.message, "error");
    } finally {
      setAuthFormBusy("form-sa-edit-admin", false);
    }
  });

  // 10. Master Site Lock Toggle
  document.getElementById("sa-toggle-site-lock")?.addEventListener("change", async (e) => {
    const checkbox = e.target;
    const requested = Boolean(checkbox.checked);
    checkbox.disabled = true;
    try {
      const locked = await superAdminSetSiteLock(requested);
      renderSuperAdminDashboard();
      showAuthToast(
        locked
          ? "Site Lock ENABLED — Non-Super Admins blocked from logging in."
          : "Site Lock DISABLED — Active Admins can log in normally.",
        locked ? "info" : "success",
      );
    } catch (err) {
      checkbox.checked = !requested;
      showAuthToast(err.message, "error");
    } finally {
      checkbox.disabled = false;
    }
  });

  // 11. Super Admin Self Credentials Update
  document.getElementById("form-sa-self-update")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("sa-self-name")?.value || "";
    const email = document.getElementById("sa-self-email")?.value || "";
    const newPassword = document.getElementById("sa-self-password")?.value || "";
    setAuthFormBusy("form-sa-self-update", true, "Updating...");
    try {
      const updated = await superAdminUpdateSelf({ name, email, newPassword });
      document.getElementById("sa-self-password").value = "";
      unlockWebsiteForUser(updated);
      renderSuperAdminDashboard();
      showAuthToast("Super Admin credentials updated in Supabase!", "success");
    } catch (err) {
      showAuthToast(err.message, "error");
    } finally {
      setAuthFormBusy("form-sa-self-update", false);
    }
  });

  // 12. Backup & Restore
  document.getElementById("btn-sa-export-backup")?.addEventListener("click", () => {
    try {
      assertSuperAdminCaller();
      const jsonStr = buildAuthBackupSnapshot();
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `edupublish-admins-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showAuthToast("Admin directory backup exported!", "success");
    } catch (err) {
      showAuthToast(err.message, "error");
    }
  });

  document.getElementById("input-sa-import-backup")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { updatedCount, skippedNew } = await restoreAuthBackupSnapshot(text);
      await superAdminFetchRoster();
      renderSuperAdminDashboard();
      const msg =
        skippedNew > 0
          ? `Restored ${updatedCount} item(s). ${skippedNew} new admin(s) lacked passwords — add them manually.`
          : `Backup restored cleanly (${updatedCount} updated)!`;
      showAuthToast(msg, "success");
    } catch (err) {
      showAuthToast(`Restore failed: ${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  });
}

function attachSupabaseAuthListenerAsync() {
  ensureSupabaseSdkLoaded(8000)
    .then(() => {
      const client = getSupabaseClient();
      client.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT" && !authSignOutInProgress && authCurrentUser) {
          authCurrentUser = null;
          clearAuthUiProfileCache();
          stopSessionMonitor();
          lockWebsiteToLoginScreen("login", "Signed out. Please sign in again.", true);
        }
      });
    })
    .catch(() => {});
}

async function verifySessionInBackground() {
  try {
    const sessionCheck = await getValidatedCurrentUser({ recordLogin: false });
    if (sessionCheck.valid && sessionCheck.user) {
      unlockWebsiteForUser(sessionCheck.user);
      return true;
    }
    // Only kick out on explicit revocation / invalid session, NOT temporary offline blip when cached session is fresh
    if (!sessionCheck.transient) {
      stopSessionMonitor();
      const hasSa = readAuthUiCache()?.hasSuperAdmin !== false;
      lockWebsiteToLoginScreen(hasSa ? "login" : "setup", sessionCheck.reason || "", hasSa);
      return false;
    }
  } catch {
    // Keep optimistic access if transient timeout while background-verifying
  }
  return true;
}

async function startFastAuthBoot() {
  if (authBootStarted) return;
  authBootStarted = true;

  const uiCache = readAuthUiCache();
  const rawSession = readRawLocalSupabaseSession();

  // FAST PATH 1: User already signed in previously & cached profile is active (< 20ms unlock!)
  if (
    rawSession &&
    uiCache?.profile &&
    uiCache.profile.id === rawSession.user.id &&
    uiCache.profile.status === "active" &&
    (uiCache.profile.role === "superadmin" || !uiCache.siteLockForAdmins)
  ) {
    hideCheckingBanner();
    unlockWebsiteForUser(uiCache.profile);
    attachSupabaseAuthListenerAsync();
    verifySessionInBackground();
    return;
  }

  // FAST PATH 2: Signed out locally, and browser already knows Super Admin exists (< 20ms Sign-In screen!)
  if (!rawSession && uiCache?.hasSuperAdmin === true) {
    lockWebsiteToLoginScreen("login", "", true);
    attachSupabaseAuthListenerAsync();
    // Silent background double-check in case Super Admin was cleared remotely
    fetchBootstrapStatusFast(5500)
      .then((hasSa) => {
        if (!hasSa && !authCurrentUser) {
          lockWebsiteToLoginScreen("setup", "", false);
        }
      })
      .catch(() => {});
    return;
  }

  // PATH 3: Unknown / fresh session state -> resolve fast via fetch/session check with strict timeout
  showCheckingBanner();
  attachSupabaseAuthListenerAsync();

  try {
    if (rawSession) {
      const sessionCheck = await getValidatedCurrentUser({ recordLogin: false });
      if (sessionCheck.valid && sessionCheck.user) {
        hideCheckingBanner();
        unlockWebsiteForUser(sessionCheck.user);
        return;
      }
    }

    const hasSa = await fetchBootstrapStatusFast(5500);
    if (!hasSa) {
      lockWebsiteToLoginScreen("setup", "", false);
    } else {
      lockWebsiteToLoginScreen("login", "", true);
    }
  } catch (err) {
    lockWebsiteToLoginScreen(
      "login",
      `Could not reach Supabase Auth server (${err.message || "network timeout"}). Click below or retry.`,
      false,
    );
  }
}

function bindDocumentAuthHandlersOnce() {
  if (authListenersBound) return;
  bindAuthUIListeners();
  authListenersBound = true;

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", async () => {
      if (!document.hidden && authCurrentUser) {
        const check = await getValidatedCurrentUser({ recordLogin: false });
        if (!check.valid && !check.transient) {
          stopSessionMonitor();
          lockWebsiteToLoginScreen("login", check.reason || "Access disabled or locked by Super Admin.", true);
        }
      }
    });
  }
}

async function initAuthSystem() {
  bindDocumentAuthHandlersOnce();
  await startFastAuthBoot();
}

// Run fast gate detection IMMEDIATELY when auth.js executes in a real browser
// (all #auth-login-gate and header elements are already in DOM above this script tag!),
// and bind modal listeners cleanly once modals at bottom finish parsing.
if (typeof document !== "undefined") {
  if (typeof document.getElementById === "function" && document.getElementById("auth-login-gate")) {
    startFastAuthBoot();
  }
  if (document.readyState === "interactive" || document.readyState === "complete") {
    bindDocumentAuthHandlersOnce();
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      bindDocumentAuthHandlersOnce();
      startFastAuthBoot();
    });
  }
}
