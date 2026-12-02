const monthFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const numberFormat = new Intl.NumberFormat("zh-CN");
const rewardPerStamp = 10;
const dailyLimit = 3;

function monthStart(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function mountCalendar(container, { readRecords, readToday, onRedeem, onBackfill }, initialReward) {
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
    <p class="calendar-backfill-hint">点过去的日期，就能补签那天忘盖的猫爪章。</p>
    <section class="calendar-backfill" id="calendar-backfill" aria-labelledby="calendar-backfill-title" hidden>
      <div class="calendar-backfill-header">
        <h3 id="calendar-backfill-title" tabindex="-1">补打卡</h3>
        <button class="calendar-backfill-close" type="button" data-calendar-backfill-close>收起</button>
      </div>
      <p class="calendar-backfill-summary" data-calendar-backfill-summary></p>
      <form class="calendar-backfill-form">
        <label for="calendar-backfill-count">要补几个猫爪章？</label>
        <select id="calendar-backfill-count" data-calendar-backfill-count></select>
        <button class="calendar-backfill-submit" type="submit" data-calendar-backfill-submit>确认补打卡</button>
      </form>
      <p class="calendar-backfill-status" data-calendar-backfill-status role="status" aria-atomic="true"></p>
    </section>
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
  const backfill = container.querySelector(".calendar-backfill");
  const backfillHeading = backfill.querySelector("h3");
  const backfillClose = backfill.querySelector("[data-calendar-backfill-close]");
  const backfillSummary = backfill.querySelector("[data-calendar-backfill-summary]");
  const backfillForm = backfill.querySelector("form");
  const backfillCount = backfillForm.querySelector("select");
  const backfillSubmit = backfillForm.querySelector("button");
  const backfillStatus = backfill.querySelector("[data-calendar-backfill-status]");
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
  let backfillDate = null;
  let pendingBackfill = false;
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

  function setBackfillStatus(message = "", isError = false) {
    backfillStatus.classList.toggle("calendar-backfill-error", isError);
    backfillStatus.textContent = message;
  }

  function dateControl(key) {
    return dates.querySelector(`[data-calendar-date="${key}"]`);
  }

  function closeBackfill(restoreFocus = false) {
    if (!backfillDate) return;
    const control = dateControl(backfillDate);
    control?.setAttribute("aria-expanded", "false");
    backfillDate = null;
    backfill.hidden = true;
    setBackfillStatus();
    if (restoreFocus) control?.focus();
  }

  function refreshBackfill(records) {
    if (!backfillDate) return;
    const existing = records.get(backfillDate) ?? 0;
    const remaining = Math.max(0, dailyLimit - existing);
    const label = dayFormat.format(new Date(`${backfillDate}T12:00:00`));
    backfillHeading.textContent = `${label}补打卡`;
    backfillSummary.textContent = remaining
      ? `已打卡 ${existing} 次，最多还能补 ${remaining} 个章。`
      : `已打卡 ${existing} 次，当天的猫爪章已经盖满啦。`;
    if (backfillCount.options.length !== remaining) {
      const choice = Math.min(Number(backfillCount.value) || 1, remaining);
      backfillCount.replaceChildren(...Array.from({ length: remaining }, (_, index) => {
        const option = document.createElement("option");
        option.value = String(index + 1);
        option.textContent = `${index + 1} 个`;
        return option;
      }));
      backfillCount.value = String(choice);
    }
    backfillForm.hidden = remaining === 0;
    backfillForm.setAttribute("aria-busy", String(pendingBackfill));
    backfillSubmit.setAttribute("aria-disabled", String(pendingBackfill));
    backfillSubmit.textContent = pendingBackfill ? "补打卡中…" : "确认补打卡";
  }

  function renderDates(records, today) {
    const year = selectedMonth.getFullYear();
    const monthIndex = selectedMonth.getMonth();
    const firstColumn = (selectedMonth.getDay() + 6) % 7;
    const days = new Date(year, monthIndex + 1, 0).getDate();
    const slots = Math.ceil((firstColumn + days) / 7) * 7;
    const rows = document.createDocumentFragment();
    const focusedDate = dates.contains(document.activeElement) ? document.activeElement.dataset.calendarDate : null;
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
      if (key < today && typeof onBackfill === "function") {
        const control = document.createElement("button");
        const label = dayFormat.format(new Date(year, monthIndex, dayNumber));
        control.type = "button";
        control.className = "calendar-date-button";
        control.dataset.calendarDate = key;
        control.setAttribute("aria-label", `${label}，已打卡 ${count} 次，补打卡`);
        control.setAttribute("aria-controls", backfill.id);
        control.setAttribute("aria-expanded", String(key === backfillDate));
        cell.classList.add("calendar-day-selectable");
        control.append(day, dayCount);
        cell.append(control);
      } else {
        cell.append(day, dayCount);
      }
    }

    dates.replaceChildren(rows);
    if (focusedDate) dateControl(focusedDate)?.focus({ preventScroll: true });
  }

  function refresh(nextReward) {
    Object.assign(reward, nextReward);

    const today = readToday();
    const latestMonth = monthStart(new Date(`${today}T12:00:00`));
    if (selectedMonth.getTime() === currentMonth.getTime()) selectedMonth = latestMonth;
    currentMonth = latestMonth;
    if (backfillDate && (backfillDate >= today || !backfillDate.startsWith(dateKey(selectedMonth).slice(0, 7)))) {
      closeBackfill();
    }

    const records = readRecords();
    const label = monthFormat.format(selectedMonth);
    if (month.textContent !== label) month.textContent = label;
    table.setAttribute("aria-label", `${label}喝水打卡`);
    next.setAttribute("aria-disabled", String(selectedMonth >= currentMonth));

    let total = 0;
    for (const count of records.values()) total += count;
    totalCount.textContent = numberFormat.format(total);
    renderDates(records, today);
    refreshBackfill(records);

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
  dates.addEventListener("click", (event) => {
    const control = event.target.closest("[data-calendar-date]");
    if (!control) return;
    const key = control.dataset.calendarDate;
    if (key === backfillDate) {
      closeBackfill(true);
      return;
    }
    closeBackfill();
    backfillDate = key;
    backfillCount.value = "1";
    control.setAttribute("aria-expanded", "true");
    backfill.hidden = false;
    refreshBackfill(readRecords());
    backfillHeading.focus();
  });
  backfillClose.addEventListener("click", () => closeBackfill(true));
  backfill.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeBackfill(true);
  });
  backfillForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const key = backfillDate;
    if (!key || pendingBackfill || key >= readToday()) return;
    const records = readRecords();
    const count = Number(backfillCount.value);
    const existing = records.get(key) ?? 0;
    if (!Number.isInteger(count) || count < 1 || count + existing > dailyLimit) {
      refreshBackfill(records);
      setBackfillStatus("可补数量已变化，请重新选择。", true);
      return;
    }
    pendingBackfill = true;
    setBackfillStatus();
    refreshBackfill(records);
    try {
      await onBackfill(key, count);
      if (backfillDate === key) {
        setBackfillStatus(`补打卡成功，盖了 ${count} 个猫爪章！`);
        if (backfillForm.hidden && !backfill.contains(document.activeElement)) backfillHeading.focus();
      }
    } catch (error) {
      if (backfillDate === key) setBackfillStatus(error?.message || "暂时无法补打卡，请稍后重试。", true);
    } finally {
      pendingBackfill = false;
      refreshBackfill(readRecords());
    }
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

  refresh(initialReward);
  return { refresh };
}
