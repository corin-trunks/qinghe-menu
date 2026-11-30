const api = "https://yunyun-water-rewards.trunkswinky.chatgpt.site/api/tracker";
const accessKey = "yunyun-water:browser:v1";
const legacyPrefix = "yunyun-water:v1:";
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

export function readLegacyRecords() {
  const records = new Map();
  try {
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

function isTrackerState(state) {
  return typeof state?.day === "string" && dayPattern.test(state.day) &&
    Array.isArray(state.records) && Number.isInteger(state.available);
}

export function createRewardsClient(legacyRecords, { onStorageUnavailable }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const legacy = Array.from(legacyRecords, ([date, count]) => ({ date, count }))
    .sort((first, second) => second.date.localeCompare(first.date))
    .slice(0, 366);
  let tokenPromise;
  let initialized = false;

  function readOrCreateToken() {
    const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
      byte.toString(16).padStart(2, "0")).join("");
    try {
      const existing = localStorage.getItem(accessKey);
      if (/^[a-f0-9]{64}$/.test(existing)) return existing;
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
      tokenPromise = navigator.locks?.request(accessKey, readOrCreateToken).catch(readOrCreateToken) ??
        Promise.resolve(readOrCreateToken());
    }
    return tokenPromise;
  }

  async function request(action, details = {}) {
    const token = await getToken();
    const payload = { action, timeZone, ...details };
    if (!initialized) payload.legacy = legacy;
    const options = {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "omit",
      cache: "no-store",
    };

    async function send() {
      return fetch(api, { ...options, signal: AbortSignal.timeout(6500) });
    }

    let response;
    try {
      response = await send();
    } catch (error) {
      if (action === "state") throw error;
      // Keep the request ID unchanged if the server received the first write.
      response = await send();
    }

    if (!response.ok) throw new Error(`打卡服务响应 ${response.status}`);
    const state = await response.json();
    if (!isTrackerState(state)) throw new Error("打卡服务返回了无效记录");
    initialized = true;
    return state;
  }

  return {
    state: () => request("state"),
    checkIn: () => request("checkin", { requestId: crypto.randomUUID() }),
    redeem: (count) => request("redeem", { requestId: crypto.randomUUID(), count }),
  };
}
