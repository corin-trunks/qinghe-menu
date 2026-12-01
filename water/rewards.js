const service = "https://yunyun-water-rewards.trunkswinky.chatgpt.site";
const accessKey = "yunyun-water:browser:v1";
export const accountStorageKey = "yunyun-water:account:v1";
const legacyPrefix = "yunyun-water:v1:";
const legacyAttachedKey = "yunyun-water:legacy-attached";
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const tokenPattern = /^[a-f0-9]{64}$/i;
const requestTimeout = 12_000;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function newToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const uuid = hex(bytes);
  return `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20)}`;
}

export function readLegacyRecords() {
  const records = new Map();
  try {
    if (localStorage.getItem(legacyAttachedKey)) return records;
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(legacyPrefix)) continue;
      const date = key.slice(legacyPrefix.length);
      const count = Number(localStorage.getItem(key));
      if (dayPattern.test(date) && Number.isInteger(count) && count > 0 && count <= 3) {
        records.set(date, count);
      }
    }
  } catch {
    // Browsers that disallow storage have no accessible legacy records.
  }
  return records;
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

export function createRewardsClient(legacyRecords, { onStorageUnavailable }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let legacy = Array.from(legacyRecords, ([date, count]) => ({ date, count }))
    .sort((first, second) => second.date.localeCompare(first.date))
    .slice(0, 366);
  let tokenPromise;
  let initialized = false;
  let account = readStoredAccount();

  function readStoredAccount() {
    try {
      const saved = JSON.parse(localStorage.getItem(accountStorageKey));
      if (typeof saved?.username === "string" && tokenPattern.test(saved.sessionToken)) return saved;
    } catch {
      // Some embedded browsers restrict persistent storage.
    }
    return null;
  }

  function rememberAccount(next) {
    account = next;
    initialized = false;
    try {
      if (next) localStorage.setItem(accountStorageKey, JSON.stringify(next));
      else localStorage.removeItem(accountStorageKey);
    } catch {
      onStorageUnavailable();
    }
  }

  function readOrCreateToken() {
    try {
      const existing = localStorage.getItem(accessKey);
      if (tokenPattern.test(existing)) return existing;
      const token = newToken();
      localStorage.setItem(accessKey, token);
      return token;
    } catch {
      onStorageUnavailable();
      return newToken();
    }
  }

  function getToken() {
    if (!tokenPromise) {
      tokenPromise = Promise.resolve().then(() => {
        const locks = navigator.locks;
        return typeof locks?.request === "function"
          ? locks.request(accessKey, readOrCreateToken)
          : readOrCreateToken();
      }).catch(readOrCreateToken);
    }
    return tokenPromise;
  }

  function rotateGuest() {
    const token = newToken();
    tokenPromise = Promise.resolve(token);
    legacy = [];
    initialized = false;
    try {
      localStorage.setItem(accessKey, token);
      localStorage.setItem(legacyAttachedKey, "1");
    } catch {
      onStorageUnavailable();
    }
  }

  async function request(action, details = {}, retryIdentity = true) {
    const guestToken = await getToken();
    const payload = { action, timeZone, guestToken, ...details };
    if (account) payload.sessionToken = account.sessionToken;
    if (!initialized) payload.legacy = legacy;

    let state;
    try {
      state = await post("/api/tracker", payload, true);
    } catch (error) {
      if (error.code === "session_expired") {
        rememberAccount(null);
      } else if (error.code === "guest_linked") {
        rotateGuest();
      } else {
        throw error;
      }
      if (action === "state" && retryIdentity) return request(action, details, false);
      throw error;
    }
    if (!dayPattern.test(state.day) || !Array.isArray(state.records) || !Number.isInteger(state.available)) {
      throw new ServiceError("unavailable");
    }
    initialized = true;
    return state;
  }

  async function signIn(action, username, password) {
    const payload = { action, username, password };
    if (action === "register") Object.assign(payload, { guestToken: await getToken(), timeZone, legacy });
    const next = await post("/api/account", payload);
    if (typeof next.username !== "string" || !tokenPattern.test(next.sessionToken)) {
      throw new ServiceError("unavailable");
    }
    rememberAccount({ username: next.username, sessionToken: next.sessionToken });
    if (action === "register") rotateGuest();
  }

  function syncAccount() {
    const next = readStoredAccount();
    if (next?.sessionToken === account?.sessionToken) return false;
    account = next;
    initialized = false;
    tokenPromise = undefined;
    return true;
  }

  async function logout() {
    const sessionToken = account?.sessionToken;
    rememberAccount(null);
    if (sessionToken) void post("/api/account", { action: "logout", sessionToken }, true).catch(() => {});
  }

  return {
    state: () => request("state"),
    checkIn: () => request("checkin", { requestId: requestId() }),
    backfill: (date, count) => request("backfill", { date, count, requestId: requestId() }),
    redeem: (count) => request("redeem", { requestId: requestId(), count }),
    readAccount: () => account ? { username: account.username } : null,
    register: (username, password) => signIn("register", username, password),
    login: (username, password) => signIn("login", username, password),
    logout,
    syncAccount,
  };
}
