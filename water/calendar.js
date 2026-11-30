const monthFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const numberFormat = new Intl.NumberFormat("zh-CN");
const rewardPerStamp = 10;

function monthStart(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function mountCalendar(container, { readRecords, readToday, onRedeem }) {
  container.innerHTML = `
    <div class="calendar-header">
      <h2>喝水日历</h2>
      <div class="calendar-total">
        <span>累计打卡</span>
        <strong class="calendar-total-count">0</strong>
        <span>次</span>
      </div>
    </div>
    <div class="calendar-month-controls">
      <button class="calendar-month-button calendar-previous" type="button" aria-label="上个月">
        <span aria-hidden="true">‹</span>
      </button>
      <h3 class="calendar-month" aria-live="polite" aria-atomic="true"></h3>
      <button class="calendar-month-button calendar-next" type="button" aria-label="下个月">
        <span aria-hidden="true">›</span>
      </button>
    </div>
    <table class="calendar-table">
      <thead>
        <tr>
          <th scope="col" aria-label="星期一">一</th>
          <th scope="col" aria-label="星期二">二</th>
          <th scope="col" aria-label="星期三">三</th>
          <th scope="col" aria-label="星期四">四</th>
          <th scope="col" aria-label="星期五">五</th>
          <th scope="col" aria-label="星期六">六</th>
          <th scope="col" aria-label="星期日">日</th>
        </tr>
      </thead>
      <tbody></tbody>
    </table>
    <div class="calendar-reward">
      <div>
        <h3>喝水奖励</h3>
        <p class="calendar-balance">可兑换 <strong class="calendar-available">0</strong> 元</p>
      </div>
      <button class="calendar-redeem" type="button" aria-haspopup="dialog" disabled>兑换奖励</button>
      <p class="calendar-redeem-status" role="status" aria-atomic="true"></p>
    </div>
    <dialog class="calendar-redeem-dialog" aria-labelledby="calendar-redeem-title">
      <form class="calendar-redeem-form" method="dialog">
        <h3 id="calendar-redeem-title">兑换猫爪章</h3>
        <label class="calendar-redeem-label" for="calendar-stamp-count">要兑换几个章？</label>
        <input class="calendar-stamp-input" id="calendar-stamp-count" type="number"
          inputmode="numeric" min="1" step="1" required autofocus aria-describedby="calendar-redeem-limit">
        <p class="calendar-redeem-limit" id="calendar-redeem-limit"></p>
        <p class="calendar-redeem-preview" aria-live="polite" aria-atomic="true"></p>
        <div class="calendar-redeem-actions">
          <button class="calendar-redeem-cancel" type="button">取消</button>
          <button class="calendar-redeem-confirm" type="submit">确认兑换</button>
        </div>
      </form>
    </dialog>
  `;

  const totalCount = container.querySelector(".calendar-total-count");
  const previous = container.querySelector(".calendar-previous");
  const next = container.querySelector(".calendar-next");
  const month = container.querySelector(".calendar-month");
  const table = container.querySelector(".calendar-table");
  const dates = table.tBodies[0];
  const available = container.querySelector(".calendar-available");
  const redeem = container.querySelector(".calendar-redeem");
  const status = container.querySelector(".calendar-redeem-status");
  const dialog = container.querySelector(".calendar-redeem-dialog");
  const form = dialog.querySelector(".calendar-redeem-form");
  const input = dialog.querySelector(".calendar-stamp-input");
  const limit = dialog.querySelector(".calendar-redeem-limit");
  const preview = dialog.querySelector(".calendar-redeem-preview");
  const cancel = dialog.querySelector(".calendar-redeem-cancel");
  const confirm = dialog.querySelector(".calendar-redeem-confirm");
  let currentMonth = monthStart(new Date(`${readToday()}T12:00:00`));
  let selectedMonth = currentMonth;
  const reward = { available: 0, redeemStatus: "", pending: false };

  function redeemableStamps() {
    return Math.floor(reward.available / rewardPerStamp);
  }

  function refreshPreview() {
    const amount = input.valueAsNumber * rewardPerStamp;
    const text = input.validity.valid ? `本次兑换 ${numberFormat.format(amount)} 元` : "";
    if (preview.textContent !== text) preview.textContent = text;
  }

  function refreshDialog() {
    const maximum = redeemableStamps();
    input.max = maximum;
    limit.textContent = `目前可兑换 ${numberFormat.format(maximum)} 个章，每个章 10 元。`;
    confirm.disabled = reward.pending || maximum < 1;
    refreshPreview();
  }

  function renderDates(records, today) {
    const year = selectedMonth.getFullYear();
    const monthIndex = selectedMonth.getMonth();
    const firstColumn = (selectedMonth.getDay() + 6) % 7;
    const days = new Date(year, monthIndex + 1, 0).getDate();
    const slots = Math.ceil((firstColumn + days) / 7) * 7;
    const rows = document.createDocumentFragment();
    let row;

    for (let slot = 0; slot < slots; slot += 1) {
      if (slot % 7 === 0) {
        row = document.createElement("tr");
        rows.append(row);
      }

      const cell = row.insertCell();
      const dayNumber = slot - firstColumn + 1;
      if (dayNumber < 1 || dayNumber > days) continue;

      const key = dateKey(new Date(year, monthIndex, dayNumber));
      const count = records.get(key) ?? 0;
      const dayStatus = count > 0 ? "recorded" : key < today ? "missed" : "pending";
      const day = document.createElement("span");
      const dayCount = document.createElement("span");
      cell.className = `calendar-day calendar-${dayStatus}`;
      cell.dataset.date = key;
      cell.classList.toggle("calendar-today", key === today);
      day.className = "calendar-day-number";
      day.textContent = dayNumber;
      if (key === today) day.setAttribute("aria-current", "date");
      dayCount.className = "calendar-day-count";
      dayCount.textContent = dayStatus === "pending" ? "待打卡" : `${count} 次`;
      cell.append(day, dayCount);
    }

    dates.replaceChildren(rows);
  }

  function refresh(nextReward) {
    Object.assign(reward, nextReward);

    const today = readToday();
    const latestMonth = monthStart(new Date(`${today}T12:00:00`));
    if (selectedMonth.getTime() === currentMonth.getTime()) selectedMonth = latestMonth;
    currentMonth = latestMonth;

    const records = readRecords();
    const label = monthFormat.format(selectedMonth);
    if (month.textContent !== label) month.textContent = label;
    table.setAttribute("aria-label", `${label}喝水打卡`);
    next.setAttribute("aria-disabled", String(selectedMonth >= currentMonth));

    let total = 0;
    for (const count of records.values()) total += count;
    totalCount.textContent = numberFormat.format(total);
    renderDates(records, today);

    available.textContent = numberFormat.format(reward.available);
    redeem.disabled = reward.pending || redeemableStamps() < 1;
    redeem.textContent = reward.pending ? "正在兑换…" : "兑换奖励";
    if (status.textContent !== reward.redeemStatus) status.textContent = reward.redeemStatus;
    if (dialog.open) refreshDialog();
  }

  previous.addEventListener("click", () => {
    selectedMonth = monthStart(selectedMonth, -1);
    refresh();
  });
  next.addEventListener("click", () => {
    if (selectedMonth >= currentMonth) return;
    selectedMonth = monthStart(selectedMonth, 1);
    refresh();
  });
  redeem.addEventListener("click", () => {
    if (redeem.disabled || dialog.open) return;
    input.value = redeemableStamps();
    refreshDialog();
    dialog.showModal();
  });
  input.addEventListener("input", refreshPreview);
  cancel.addEventListener("click", () => dialog.close());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!dialog.open || confirm.disabled || !input.reportValidity()) return;
    const count = input.valueAsNumber;
    if (!Number.isInteger(count) || count < 1 || count > redeemableStamps()) return;
    dialog.close();
    onRedeem(count);
  });

  refresh();
  return { refresh };
}
