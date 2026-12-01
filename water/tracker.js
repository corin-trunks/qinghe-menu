import { mountCalendar } from "./calendar.js?v=3";
import { mountAccount } from "./account.js?v=2";
import { accountStorageKey, createRewardsClient, readLegacyRecords } from "./rewards.js?v=3";

const dailyLimit = 3;
const rewardPerStamp = 10;
const rewardMessage = "恭喜云云喝完一升水！获得10人民币大奖！";
const goalRewardMessage = "恭喜云云完成今天的喝水目标！获得10人民币大奖！";
const instructions = "喝完一升，就来盖一个猫爪章。";
const accountErrors = {
  invalid_credentials: "用户名或密码不正确。",
  invalid_username: "用户名须为 2–24 个字符，可以使用文字、数字、下划线或短横线。",
  invalid_password: "请检查密码长度后重试。",
  username_taken: "这个用户名已被注册。如果是你的账号，请直接登录。",
  guest_linked: "这个浏览器里的旧记录已经绑定过账号。请登录原账号后查看。",
  rate_limited: "尝试次数较多，请稍后重试。",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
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
const legacy = readLegacyRecords();
const client = createRewardsClient(legacy, { onStorageUnavailable: () => { storageNote.hidden = false; } });
let changes;
try {
  if (typeof BroadcastChannel === "function") changes = new BroadcastChannel("yunyun-water-records");
} catch {
  // This browser can still refresh when the page becomes active.
}
let records = new Map(legacy);
let state;
let displayedDay;
let operationQueue = Promise.resolve();
let refreshing = false;
let redeeming = false;
let redemptionError = "";
let midnightTimer;

const calendar = mountCalendar(document.querySelector("#water-calendar"), {
  readRecords: () => records,
  readToday: todayKey,
  onBackfill: requestBackfill,
  onRedeem: requestRedemption,
});
const accountPanel = mountAccount(document.querySelector("#water-account"), {
  readAccount: client.readAccount,
  onLogin: (username, password) => changeAccount(() => client.login(username, password)),
  onRegister: (username, password) => changeAccount(() => client.register(username, password)),
  onLogout: () => changeAccount(client.logout),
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
  if (state?.legacyCount) return "已找回这个浏览器里的早期打卡记录。";
  return "";
}

function render({ earnedReward = false } = {}) {
  const day = todayKey();
  if (displayedDay !== day) {
    displayedDay = day;
    time.dateTime = day;
    time.textContent = dateFormat.format(new Date(`${day}T12:00:00`));
    feedback.replaceChildren();
    stamps.forEach(stamp => stamp.classList.remove("is-stamping"));
  }

  const count = records.get(day) ?? 0;
  const complete = count >= dailyLimit;
  amount.textContent = count;
  progress.setAttribute("aria-valuenow", count);
  progress.setAttribute("aria-valuetext", complete ? "已达成 3 升目标" : `已打卡 ${count} 升，每天最多 3 升`);
  stamps.forEach((stamp, index) => stamp.classList.toggle("filled", index < count));
  button.disabled = !state || complete;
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

  calendar.refresh({
    available: (state?.available ?? 0) * rewardPerStamp,
    redeemStatus: calendarMessage(),
    pending: redeeming,
  });
  accountPanel.refresh();
}

function updateState(next, options) {
  state = next;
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
  state = undefined;
  records = new Map();
  displayedDay = undefined;
  redemptionError = "";
  render();
}

function reportSyncError(error) {
  if (error?.code === "session_expired" || error?.code === "guest_linked") {
    clearPreviousAccount();
    refresh();
    return;
  }
  syncErrorMessage.textContent = "暂时连不上打卡服务。";
  syncError.hidden = false;
}

function enqueue(operation) {
  void runOperation(operation).catch(reportSyncError);
}

function changeAccount(operation) {
  return runOperation(async () => {
    try {
      await operation();
    } catch (error) {
      throw new Error(accountErrors[error?.code] ?? "暂时连不上账号服务，请稍后重试。");
    }
    clearPreviousAccount();
    refresh();
  });
}

function refresh() {
  if (refreshing) return;
  refreshing = true;
  if (!state) {
    syncLoading.hidden = false;
    syncError.hidden = true;
  }
  enqueue(async () => {
    try {
      updateState(await client.state());
    } finally {
      syncLoading.hidden = true;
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
  enqueue(async () => {
    const next = await client.checkIn();
    updateState(next, { earnedReward: next.outcome === "accepted" });
    changes?.postMessage("updated");
  });
}

function requestBackfill(date, count) {
  const account = client.readAccount()?.username;
  return runOperation(async () => {
    if (account !== client.readAccount()?.username) {
      throw new Error("打卡账号已切换，请重新选择日期。");
    }

    let next;
    try {
      next = await client.backfill(date, count);
    } catch (error) {
      if (error?.code === "session_expired" || error?.code === "guest_linked") reportSyncError(error);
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
  if (redeeming) return;
  redeeming = true;
  redemptionError = "";
  render();
  enqueue(async () => {
    try {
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
  refresh();
  scheduleMidnight();
}

button.addEventListener("click", checkIn);
retryButton.addEventListener("click", () => {
  redemptionError = "";
  refresh();
});
changes?.addEventListener("message", refresh);
window.addEventListener("storage", (event) => {
  if (event.key === accountStorageKey || event.key === null) {
    enqueue(async () => {
      if (client.syncAccount()) {
        clearPreviousAccount();
        updateState(await client.state());
      }
    });
  }
});
window.addEventListener("pageshow", refreshOnReturn);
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
