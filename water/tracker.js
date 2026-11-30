import { mountCalendar } from "./calendar.js?v=2";
import { createRewardsClient, readLegacyRecords } from "./rewards.js";

const dailyLimit = 3;
const rewardPerStamp = 10;
const rewardMessage = "恭喜云云喝完一升水！获得10人民币大奖！";
const instructions = "喝完一升，就来盖一个猫爪章。";
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const button = document.querySelector("#check-in");
const buttonLabel = document.querySelector("#check-in-label");
const time = document.querySelector("#today");
const amount = document.querySelector("#amount");
const progress = document.querySelector("#progress");
const stamps = document.querySelectorAll(".stamp");
const feedback = document.querySelector("#feedback");
const syncError = document.querySelector("#sync-error");
const retryButton = document.querySelector("#retry-sync");
const storageNote = document.querySelector("#storage-note");
const legacy = readLegacyRecords();
const client = createRewardsClient(legacy, { onStorageUnavailable: () => { storageNote.hidden = false; } });
const changes = "BroadcastChannel" in window ? new BroadcastChannel("yunyun-water-records") : null;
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
  onRedeem: requestRedemption,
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
  progress.setAttribute("aria-valuetext", `已打卡 ${count} 升，每天最多 3 升`);
  stamps.forEach((stamp, index) => stamp.classList.toggle("filled", index < count));
  button.disabled = !state || complete;
  buttonLabel.textContent = complete ? "今日已打卡 3 升" : "喝完 1 升，打卡";

  if (earnedReward && count > 0) {
    stamps[count - 1].classList.add("is-stamping");
    const reward = document.createElement("span");
    reward.className = "reward";
    reward.textContent = rewardMessage;
    feedback.replaceChildren(reward);
  } else if (!feedback.querySelector(".reward")) {
    feedback.textContent = complete ? "今日打卡完成，猫猫明天再来陪你！" : instructions;
  }

  calendar.refresh({
    available: (state?.available ?? 0) * rewardPerStamp,
    redeemStatus: calendarMessage(),
    pending: redeeming,
  });
}

function updateState(next, options) {
  state = next;
  records = new Map(next.records.map(({ date, count }) => [date, count]));
  syncError.hidden = true;
  render(options);
}

function enqueue(operation) {
  operationQueue = operationQueue.then(operation).catch(() => {
    syncError.hidden = false;
  });
}

function refresh() {
  if (refreshing) return;
  refreshing = true;
  enqueue(async () => {
    try {
      updateState(await client.state());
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
  enqueue(async () => {
    const next = await client.checkIn();
    updateState(next, { earnedReward: next.outcome === "accepted" });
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
