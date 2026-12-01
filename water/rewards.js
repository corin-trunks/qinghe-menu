const service = "https://i3hoawka2xeuy7akonmlg2bene0deiiq.lambda-url.ap-southeast-2.on.aws";
export const accountStorageKey = "yunyun-water:account:v1";
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const tokenPattern = /^[a-f0-9]{64}$/i;
const requestTimeout = 12_000;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const uuid = hex(bytes);
  return `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20)}`;
}

class ServiceError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function post(path, payload, retry = false) {
  const body = JSON.stringify(payload);

  async function send() {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), requestTimeout) : undefined;
    try {
      const response = await fetch(service + path, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body,
        credentials: "omit",
        cache: "no-store",
        signal: controller?.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new ServiceError(result?.error || "unavailable", response.status);
      if (!result || typeof result !== "object") throw new ServiceError("unavailable");
      return result;
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      throw new ServiceError("network_error");
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    return await send();
  } catch (error) {
    if (!retry || (error.code !== "network_error" && error.status < 500)) throw error;
    // Reuse the same body and request ID when the first reply could have been lost.
    return send();
  }
}

export function createRewardsClient({ onStorageUnavailable }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let account = readStoredAccount();

  function readStoredAccount() {
    try {
      const saved = JSON.parse(localStorage.getItem(accountStorageKey));
      if (typeof saved?.username === "string" && typeof saved.sessionToken === "string" && tokenPattern.test(saved.sessionToken)) {
        return saved;
      }
    } catch {
      // Some embedded browsers restrict persistent storage.
    }
    return null;
  }

  function rememberAccount(next) {
    const previous = account;
    account = next;
    try {
      if (next) localStorage.setItem(accountStorageKey, JSON.stringify(next));
      else if (previous?.sessionToken === readStoredAccount()?.sessionToken) localStorage.removeItem(accountStorageKey);
    } catch {
      onStorageUnavailable();
    }
  }

  async function request(action, details = {}) {
    const activeAccount = account;
    if (!activeAccount) throw new ServiceError("login_required", 401);

    const payload = { action, timeZone, sessionToken: activeAccount.sessionToken, ...details };

    let state;
    try {
      state = await post("/api/tracker", payload, true);
    } catch (error) {
      if (account !== activeAccount) throw new ServiceError("session_changed");
      if (error.code === "session_expired" || error.code === "login_required") {
        rememberAccount(null);
      }
      throw error;
    }
    if (account !== activeAccount) throw new ServiceError("session_changed");
    if (!dayPattern.test(state.day) || !Array.isArray(state.records) || !Number.isInteger(state.available)) {
      throw new ServiceError("unavailable");
    }
    return state;
  }

  async function login(username, password) {
    const next = await post("/api/account", { action: "login", username, password });
    if (typeof next.username !== "string" || typeof next.sessionToken !== "string" || !tokenPattern.test(next.sessionToken)) {
      throw new ServiceError("unavailable");
    }
    rememberAccount({ username: next.username, sessionToken: next.sessionToken });
  }

  function syncAccount() {
    const next = readStoredAccount();
    if (next?.sessionToken === account?.sessionToken) return false;
    account = next;
    return true;
  }

  async function logout() {
    const sessionToken = account?.sessionToken;
    rememberAccount(null);
    if (sessionToken) await post("/api/account", { action: "logout", sessionToken });
  }

  return {
    state: () => request("state"),
    checkIn: () => request("checkin", { requestId: requestId() }),
    backfill: (date, count) => request("backfill", { date, count, requestId: requestId() }),
    redeem: (count) => request("redeem", { requestId: requestId(), count }),
    readAccount: () => account ? { username: account.username } : null,
    login,
    logout,
    syncAccount,
  };
}
