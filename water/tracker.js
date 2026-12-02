import { mountAccount } from "./account.js?v=5";
import { accountStorageKey, createRewardsClient } from "./rewards.js?v=5";

const dailyLimit = 3;
const rewardPerStamp = 10;
const rewardMessage = "恭喜云云喝完一升水！获得10人民币大奖！";
const goalRewardMessage = "恭喜云云完成今天的喝水目标！获得10人民币大奖！";
const instructions = "喝完一升，就来盖一个猫爪章。";
const accountErrors = {
  invalid_credentials: "用户名或密码不正确。",
  invalid_username: "用户名须为 2–24 个字符，可以使用文字、数字、下划线或短横线。",
  invalid_password: "请检查密码长度后重试。",
  rate_limited: "尝试次数较多，请稍后重试。",
  network_error: "当前网络无法连接账号服务。请换一个网络或稍后重试。",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const hero = document.querySelector(".hero");
const catReaction = hero.querySelector(".cat-reaction");
const catGreeting = document.querySelector("#cat-greeting");
const catMoods = [
  { image: "rest", greeting: catGreeting.textContent },
  { image: "curious", greeting: "一枚章，猫猫歪头看水杯。" },
  { image: "paw", greeting: "两枚章，金渐层抬起小爪。" },
  { image: "nuzzle", greeting: "三枚章盖满啦，两只猫贴脸蹭蹭。" },
];
const mobilePortrait = window.matchMedia("(max-width: 34rem)");
const privateContent = document.querySelector("#water-private");
const calendarContainer = document.querySelector("#water-calendar");
const button = document.querySelector("#check-in");
const buttonLabel = document.querySelector("#check-in-label");
const time = document.querySelector("#today");
const amount = document.querySelector("#amount");
const progress = document.querySelector("#progress");
const stamps = document.querySelectorAll(".stamp");
const feedback = document.querySelector("#feedback");
const syncLoading = document.querySelector("#sync-loading");
const syncError = document.querySelector("#sync-error");
const syncErrorMessage = document.querySelector("#sync-error-message");
const retryButton = document.querySelector("#retry-sync");
const storageNote = document.querySelector("#storage-note");
const client = createRewardsClient({ onStorageUnavailable: () => { storageNote.hidden = false; } });
let changes;
try {
  if (typeof BroadcastChannel === "function") changes = new BroadcastChannel("yunyun-water-records");
} catch {
  // This browser can still refresh when the page becomes active.
}
let records = new Map();
let state;
let calendar;
let calendarLoad;
let calendarStyles;
let calendarModuleFailures = 0;
let accountGeneration = 0;
let displayedDay;
let operationQueue = Promise.resolve();
let refreshing = false;
let readingState = false;
let lastVerifiedAt = 0;
let redeeming = false;
let redemptionError = "";
let midnightTimer;

const accountPanel = mountAccount(document.querySelector("#water-account"), {
  onLogin: loginAccount,
  onLogout: logoutAccount,
});

function localDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function todayKey() {
  return state?.day ?? localDate(new Date());
}

function calendarMessage() {
  if (redemptionError) return redemptionError;
  const claim = state?.latest;
  if (claim?.status === "pending") return `已提交 ${claim.count} 个章（${claim.amount} 元）的申请，等待兑奖。`;
  if (claim?.status === "paid") return `上次已兑 ${claim.count} 个章（${claim.amount} 元）。`;
  if (claim?.status === "declined") return "上次申请未通过，印章已退回余额。";
  return "";
}

function calendarReward() {
  return {
    available: state.available * rewardPerStamp,
    redeemStatus: calendarMessage(),
    pending: redeeming,
  };
}

function loadCalendarStyles() {
  if (!calendarStyles) {
    calendarStyles = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "calendar.css?v=5";
      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        calendarStyles = undefined;
        reject(new Error("Calendar stylesheet unavailable"));
      };
      document.head.append(link);
    });
  }
  return calendarStyles;
}

function renderCalendar() {
  if (calendar) {
    calendar.refresh(calendarReward());
    return;
  }
  if (calendarLoad) return;

  calendarContainer.textContent = "正在加载喝水日历…";
  // A failed module request can stay cached until its URL changes.
  const retry = calendarModuleFailures ? `&retry=${calendarModuleFailures}` : "";
  const module = import(`./calendar.js?v=4${retry}`).catch(error => {
    calendarModuleFailures += 1;
    throw error;
  });
  calendarLoad = Promise.all([module, loadCalendarStyles()]).then(([{ mountCalendar }]) => {
    if (!hasActiveTracker()) return;
    calendar = mountCalendar(calendarContainer, {
      readRecords: () => records,
      readToday: todayKey,
      onBackfill: requestBackfill,
      onRedeem: requestRedemption,
    }, calendarReward());
  }).catch(() => {
    if (!hasActiveTracker()) return;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "重试";
    button.addEventListener("click", renderCalendar, { once: true });
    calendarContainer.replaceChildren("日历暂时加载失败。 ", button);
  }).finally(() => { calendarLoad = undefined; });
}

function hasActiveTracker(generation = accountGeneration) {
  return Boolean(state && client.readAccount() && generation === accountGeneration);
}

function portraitFile(mood, size) {
  return `cats-huajuan-${mood.image}-${size}.webp`;
}

function setPortrait(element, mood) {
  element.style.setProperty("--cat-mobile", `url("${portraitFile(mood, "mobile")}")`);
  element.style.setProperty("--cat-wide", `url("${portraitFile(mood, "wide")}")`);
}

function showCatMood(count, celebrate, day) {
  const previous = Number(hero.dataset.stamps);
  if (previous === count && !celebrate) return;
  catReaction.replaceChildren();
  if (celebrate && count > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const before = document.createElement("span");
    before.className = "cat-before";
    const oldMood = catMoods[displayedDay === day ? previous : 0];
    setPortrait(before, oldMood);
    const cheer = document.createElement("span");
    cheer.className = "cat-cheer";
    catReaction.append(before, cheer);
  }
  const mood = catMoods[count];
  setPortrait(hero, mood);
  hero.dataset.stamps = String(count);
  catGreeting.textContent = mood.greeting;
}

function render({ earnedReward = false } = {}) {
  const account = client.readAccount();
  const verified = hasActiveTracker();
  const day = todayKey();
  const count = verified ? records.get(day) ?? 0 : 0;
  showCatMood(count, earnedReward, day);
  privateContent.hidden = !verified;
  accountPanel.refresh({ account: verified ? account : null, awaitingVerification: Boolean(account && !verified) });
  if (!verified) return;

  if (displayedDay !== day) {
    displayedDay = day;
    time.dateTime = day;
    time.textContent = dateFormat.format(new Date(`${day}T12:00:00`));
    feedback.replaceChildren();
    stamps.forEach(stamp => stamp.classList.remove("is-stamping"));
  }

  const complete = count >= dailyLimit;
  amount.textContent = count;
  progress.setAttribute("aria-valuenow", count);
  progress.setAttribute("aria-valuetext", complete ? "已达成 3 升目标" : `已打卡 ${count} 升，每天最多 3 升`);
  stamps.forEach((stamp, index) => stamp.classList.toggle("filled", index < count));
  button.disabled = complete;
  buttonLabel.textContent = complete
    ? "今日已达成 3 升目标"
    : count === dailyLimit - 1 ? "喝到 2.5 升，打卡" : "喝完 1 升，打卡";

  if (earnedReward && count > 0) {
    stamps[count - 1].classList.add("is-stamping");
    const reward = document.createElement("span");
    reward.className = "reward";
    reward.textContent = complete ? goalRewardMessage : rewardMessage;
    feedback.replaceChildren(reward);
  } else if (!feedback.querySelector(".reward")) {
    feedback.textContent = complete
      ? "今日打卡完成，猫猫明天再来陪你！"
      : count === dailyLimit - 1 ? "再喝半升，就能盖上今天最后一枚猫爪章啦！" : instructions;
  }

  renderCalendar();
}

function updateState(next, options) {
  state = next;
  lastVerifiedAt = performance.now();
  records = new Map(next.records.map(({ date, count }) => [date, count]));
  syncError.hidden = true;
  render(options);
}

function runOperation(operation) {
  const result = operationQueue.then(operation);
  operationQueue = result.catch(() => {});
  return result;
}

function clearPreviousAccount() {
  accountGeneration += 1;
  state = undefined;
  lastVerifiedAt = 0;
  records = new Map();
  displayedDay = undefined;
  redeeming = false;
  redemptionError = "";
  syncLoading.hidden = true;
  syncError.hidden = true;
  privateContent.hidden = true;
  button.disabled = true;
  time.removeAttribute("datetime");
  time.textContent = "";
  amount.textContent = "0";
  progress.setAttribute("aria-valuenow", "0");
  progress.removeAttribute("aria-valuetext");
  stamps.forEach(stamp => stamp.classList.remove("filled", "is-stamping"));
  feedback.replaceChildren();
  calendarContainer.querySelector("dialog[open]")?.close();
  calendarContainer.replaceChildren();
  calendar = undefined;
  render();
}

function reportSyncError(error) {
  if (error?.code === "session_changed") {
    refresh();
    return;
  }
  if (error?.code === "session_expired" || error?.code === "login_required") {
    clearPreviousAccount();
    accountPanel.showError("登录已过期，请重新登录。");
    return;
  }
  syncErrorMessage.textContent = error?.code === "network_error"
    ? "当前网络无法连接打卡服务。请换一个网络或稍后重试。"
    : "打卡服务暂时无法响应，请稍后重试。";
  syncError.hidden = false;
}

function enqueue(operation) {
  void runOperation(operation).catch(reportSyncError);
}

function loginAccount(username, password) {
  return runOperation(async () => {
    try {
      await client.login(username, password);
    } catch (error) {
      throw new Error(accountErrors[error?.code] ?? "账号服务暂时无法响应，请稍后重试。");
    }
    clearPreviousAccount();
    try {
      await readState();
      return hasActiveTracker();
    } catch (error) {
      reportSyncError(error);
      return false;
    }
  });
}

function logoutAccount() {
  const signOut = client.logout();
  clearPreviousAccount();
  return signOut.catch(() => {
    throw new Error("已在这台设备退出登录，暂时无法确认服务器是否结束会话。");
  });
}

async function readState() {
  if (!client.readAccount()) return;
  readingState = true;
  if (!state) {
    syncLoading.hidden = false;
    syncError.hidden = true;
  }
  try {
    updateState(await client.state());
  } finally {
    readingState = false;
    syncLoading.hidden = true;
  }
}

function refresh() {
  if (refreshing || !client.readAccount()) return;
  refreshing = true;
  enqueue(async () => {
    try {
      await readState();
    } finally {
      refreshing = false;
    }
  });
}

function scheduleMidnight() {
  clearTimeout(midnightTimer);
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnightTimer = setTimeout(() => {
    refresh();
    scheduleMidnight();
  }, nextMidnight - now + 90);
}

function checkIn() {
  const generation = accountGeneration;
  if (!hasActiveTracker(generation)) return;
  enqueue(async () => {
    if (!hasActiveTracker(generation)) return;
    const nextMood = catMoods[(records.get(todayKey()) ?? 0) + 1];
    if (nextMood) {
      const image = new Image();
      image.src = portraitFile(nextMood, mobilePortrait.matches ? "mobile" : "wide");
    }
    const next = await client.checkIn();
    updateState(next, { earnedReward: next.outcome === "accepted" });
    changes?.postMessage("updated");
  });
}

function requestBackfill(date, count) {
  const generation = accountGeneration;
  return runOperation(async () => {
    if (!hasActiveTracker(generation)) {
      throw new Error("请重新登录后补签。");
    }

    let next;
    try {
      next = await client.backfill(date, count);
    } catch (error) {
      if (["session_expired", "login_required", "session_changed"].includes(error?.code)) reportSyncError(error);
      throw new Error(error?.code === "invalid_date"
        ? "只能给今天以前的日期补签哦。"
        : "暂时无法补签，请稍后重试。");
    }
    updateState(next);
    if (next.outcome === "limit") {
      throw new Error("那天剩余的补签次数变了，请重新选一下。");
    }
    changes?.postMessage("updated");
  });
}

function requestRedemption(count) {
  const generation = accountGeneration;
  if (redeeming || !hasActiveTracker(generation)) return;
  redeeming = true;
  redemptionError = "";
  render();
  enqueue(async () => {
    try {
      if (!hasActiveTracker(generation)) return;
      const next = await client.redeem(count);
      if (next.outcome === "insufficient") redemptionError = "可兑换印章数已变化，请确认余量后再申请。";
      updateState(next);
      changes?.postMessage("updated");
    } catch (error) {
      redemptionError = "暂时无法确认兑换结果，请刷新记录后重试。";
      throw error;
    } finally {
      redeeming = false;
      render();
    }
  });
}

function refreshOnReturn() {
  // Focus, visibilitychange and pageshow often fire together on mobile.
  const recent = state && displayedDay === localDate(new Date()) && performance.now() - lastVerifiedAt < 1500;
  if (!readingState && !recent) refresh();
  scheduleMidnight();
}

button.addEventListener("click", checkIn);
catReaction.addEventListener("animationend", event => {
  if (event.target.parentElement === catReaction) event.target.remove();
});
retryButton.addEventListener("click", () => {
  redemptionError = "";
  refresh();
});
changes?.addEventListener("message", refresh);
window.addEventListener("storage", (event) => {
  if ((event.key === accountStorageKey || event.key === null) && client.syncAccount()) {
    clearPreviousAccount();
    accountPanel.showError();
    refresh();
  }
});
window.addEventListener("pageshow", event => {
  if (event.persisted) refreshOnReturn();
});
window.addEventListener("focus", refreshOnReturn);
window.addEventListener("online", refresh);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshOnReturn();
});
setInterval(() => {
  if (!document.hidden) refresh();
}, 30000);

render();
refreshOnReturn();
