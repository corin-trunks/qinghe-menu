(() => {
  "use strict";

  const dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const mealTypes = {
    breakfast: { label: "早餐", symbol: "☀", action: "搭配说明", catalog: window.breakfastMeals },
    lunch: { label: "午餐 · 外食", symbol: "◉", action: "附近怎么点", catalog: window.lunchMeals },
    dinner: { label: "晚餐 · 自己做", symbol: "☾", action: "查看做法", catalog: window.dinnerMeals },
  };
  const mealNames = { breakfast: "早餐", lunch: "午餐", dinner: "晚餐" };
  const illustratedMeals = {
    breakfast: ["breakfast-shrimp-rice-roll", "breakfast-pumpkin-oats", "breakfast-chicken-congee", "breakfast-egg-sandwich", "breakfast-vegetable-bun", "breakfast-salmon-rice-ball", "breakfast-sweet-potato"],
    lunch: ["lunch-soy-chicken", "lunch-tomato-beef", "lunch-mackerel-set", "lunch-shrimp-wonton", "lunch-steamed-pork-ribs", "lunch-shrimp-edamame", "lunch-roasted-chicken-salad"],
    dinner: ["d-ginger-bass", "d-mushroom-chicken-rice", "d-lotus-pork-patty", "d-shrimp-eggplant", "d-beef-tomato-udon", "d-mushroom-egg-custard", "d-miso-tofu-potatoes"],
  };
  const photoFallbacks = {
    breakfast: [[/饭团|包饭|紫菜|肉粽|糯米/, 5], [/包|馒头|米糕|窝头/, 4], [/粥|燕麦/, 2], [/米粉|面线|粿条|腌面|河粉/, 7]],
    lunch: [[/面|粉|粥|粿条|牛骨汤/, 7], [/鱼|鳕|鲈/, 2]],
    dinner: [[/面|粉|乌冬|粿条/, 8], [/虾/, 3], [/豆腐|豆干/, 6], [/鸡肉|蒸鸡|鸡腿/, 1], [/鱼|鳕|鲈/, 0]],
  };
  const defaultPhoto = { breakfast: 8, lunch: 8, dinner: 7 };
  const cuisineOrder = ["粤式", "潮汕", "客家", "闽南", "江南", "北方", "家常", "日式", "韩式", "东南亚", "西式"];
  const places = window.lunchPlaces;
  const storeKey = "qinghe-menu-v1";
  const dayMs = 24 * 60 * 60 * 1000;
  const firstWeek = Date.UTC(2026, 10, 23);
  const safetyNote = "你好，麻烦完全不辣，不放香菜、辣椒、辣椒油、辣酱或胡椒粉。请确认汤底、腌料、馅料和配菜，酱汁另放。谢谢！";
  const $ = (selector) => document.querySelector(selector);
  const detail = $("#detail-dialog");
  const filter = $("#filter-dialog");
  const repeat = $("#repeat-dialog");
  const dishes = new Map(Object.values(mealTypes).flatMap(({ catalog }) => catalog.map((meal) => [meal.id, meal])));

  function shanghaiDate() {
    const dateParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (name) => Number(dateParts.find(({ type }) => type === name).value);
    return Date.UTC(part("year"), part("month") - 1, part("day"));
  }

  function monday(date) {
    return date - ((new Date(date).getUTCDay() + 6) % 7) * dayMs;
  }

  function dateLabel(date) {
    const value = new Date(date);
    return `${value.getUTCMonth() + 1}月${value.getUTCDate()}日`;
  }

  const today = shanghaiDate();
  const currentWeek = monday(today);
  const todayIndex = (today - currentWeek) / dayMs;
  let week = currentWeek;
  let day = todayIndex;
  let plan;
  let filterType;
  let detailType;
  let preferences = { flavor: "", cuisine: "" };
  let toastTimer;

  function readStore() {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey));
      if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
    } catch {
      // Menu selection remains available in the current page.
    }
    return {};
  }

  const saved = readStore();
  let placeId = places.some(({ id }) => id === saved.placeId) ? saved.placeId : places[0].id;
  let phoneCenter = "";
  let locationRequest = null;
  let locationFeedback = "";

  function save() {
    const entries = Object.entries(saved.weeks || {});
    const weeks = Object.fromEntries(entries.slice(-30));
    try {
      localStorage.setItem(storeKey, JSON.stringify({ placeId, weeks }));
    } catch {
      // A browser may disable local storage or be out of space.
    }
  }

  function planForWeek(start) {
    const rotations = Math.round((start - firstWeek) / (7 * dayMs));
    const savedPlan = saved.weeks?.[start];
    const used = new Set();
    const remainingCuisines = Object.fromEntries(Object.entries(mealTypes).map(([type, { catalog }]) => {
      const counts = new Map();
      for (const { cuisine } of catalog) counts.set(cuisine, (counts.get(cuisine) || 0) + 1);
      return [type, counts];
    }));
    return dayNames.map((_, dayIndex) => {
      return Object.fromEntries(Object.entries(mealTypes).map(([type, { catalog }]) => {
        const savedSlot = savedPlan?.[dayIndex]?.[type];
        const offset = (rotations * 5 + dayIndex) % catalog.length;
        const index = (offset + catalog.length) % catalog.length;
        const candidates = [...catalog.slice(index), ...catalog.slice(0, index)];
        const savedMeal = catalog.find(({ id }) => id === savedSlot?.id);
        const counts = remainingCuisines[type];
        const meal = savedMeal
          || candidates.find(({ title, cuisine }) => !used.has(title) && counts.get(cuisine) > 1)
          || candidates.find(({ title }) => !used.has(title)) || candidates[0];
        if (!used.has(meal.title)) counts.set(meal.cuisine, counts.get(meal.cuisine) - 1);
        used.add(meal.title);
        const history = Array.isArray(savedSlot?.history)
          ? savedSlot.history.filter((id) => catalog.some((candidate) => candidate.id === id)) : [];
        return [type, { id: meal.id, history }];
      }));
    });
  }

  function element(tag, options = {}) {
    const node = document.createElement(tag);
    if (options.className) node.className = options.className;
    if (options.text) node.textContent = options.text;
    return node;
  }

  function button(label, className, handler) {
    const node = element("button", { className, text: label });
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  function externalLink(label, href, className) {
    const node = element("a", { className, text: label });
    node.href = href;
    node.target = "_blank";
    node.rel = "noopener noreferrer";
    return node;
  }

  function renderWeek() {
    const from = new Date(week);
    const to = new Date(week + 6 * dayMs);
    const endYear = from.getUTCFullYear() === to.getUTCFullYear() ? "" : `${to.getUTCFullYear()}年`;
    $("#week-date").textContent = `${from.getUTCFullYear()}年 · ${dateLabel(week)} — ${endYear}${dateLabel(week + 6 * dayMs)}`;
    $("#plan-title").textContent = week === currentWeek ? "本周菜单" : "一周菜单";
    $("#this-week").disabled = week === currentWeek;
    const buttons = dayNames.map((name, index) => {
      const date = week + index * dayMs;
      const node = button("", "", () => {
        day = index;
        renderWeek();
        renderDay();
        $("#week-days").children[index].focus({ preventScroll: true });
      });
      node.setAttribute("aria-pressed", index === day);
      node.setAttribute("aria-label", `${name} ${dateLabel(date)}${date === today ? "，今天" : ""}`);
      if (date === today) node.setAttribute("aria-current", "date");
      node.append(element("span", { text: name }), element("b", { text: String(new Date(date).getUTCDate()).padStart(2, "0") }));
      return node;
    });
    $("#week-days").replaceChildren(...buttons);
  }

  function mealPhoto(type, meal) {
    const exact = illustratedMeals[type].indexOf(meal.id);
    const tile = exact >= 0 ? exact
      : photoFallbacks[type].find(([pattern]) => pattern.test(meal.title))?.[1] ?? defaultPhoto[type];
    const photo = element("div", { className: "meal-photo" });
    const image = element("img");
    image.alt = "";
    image.width = 384;
    image.height = 256;
    image.loading = "lazy";
    image.decoding = "async";
    image.src = `${type}-${tile + 1}.webp`;
    photo.append(image);
    if (exact < 0) photo.append(element("span", { className: "meal-photo-caption", text: "同类搭配示意" }));
    else photo.setAttribute("aria-hidden", "true");
    return photo;
  }

  function renderDay() {
    const date = week + day * dayMs;
    const title = $("#day-title");
    title.textContent = dayNames[day];
    title.append(element("span", { text: date === today ? "今天" : dateLabel(date) }));
    const titles = plan.flatMap((slots) => Object.values(slots).map(({ id }) => dishes.get(id).title));
    const noRepeat = new Set(titles).size === titles.length;
    $("#variety span").textContent = noRepeat ? "这周 21 餐不重样" : `这周 ${new Set(titles).size} 种搭配`;

    const cards = Object.entries(mealTypes).map(([type, meta]) => {
      const meal = dishes.get(plan[day][type].id);
      const card = element("article", { className: "meal-card" });
      card.dataset.kind = type;
      const heading = element("div", { className: "meal-kind" });
      const icon = element("span", { className: "meal-icon", text: meta.symbol });
      icon.setAttribute("aria-hidden", "true");
      heading.append(icon, element("span", { text: meta.label }));
      const summary = element("div", { className: "meal-summary" });
      const copy = element("div", { className: "meal-copy" });
      copy.append(heading, element("h4", { text: meal.title }), element("p", { text: meal.description }));
      summary.append(copy, mealPhoto(type, meal));
      const details = element("div", { className: "meal-meta" });
      details.append(...[meal.cuisine, meal.flavor, meal.minutes && `约 ${meal.minutes} 分钟`]
        .filter(Boolean).map((text) => element("span", { text })));
      const actions = element("div", { className: "meal-actions" });
      const view = button(meta.action, "detail", () => showDetail(type));
      const recent = button("前两天", "recent", () => showRecent(type));
      recent.setAttribute("aria-label", `前两天的${mealNames[type]}`);
      const reject = button("", "reject", () => rejectMeal(type));
      reject.setAttribute("aria-label", `${mealNames[type]}不喜欢，换一餐`);
      const refresh = element("span", { className: "refresh", text: "⟳" });
      refresh.setAttribute("aria-hidden", "true");
      reject.append(refresh, document.createTextNode("不喜欢"));
      actions.append(view, recent, reject);
      card.append(summary, details, actions);
      return card;
    });
    $("#meals").replaceChildren(...cards);
  }

  function setWeek(date) {
    week = date;
    day = week === currentWeek ? todayIndex : 0;
    plan = planForWeek(date);
    renderWeek();
    renderDay();
  }

  function available(type) {
    const used = new Set(plan.flatMap((slots) => Object.values(slots).map(({ id }) => dishes.get(id).title)));
    return mealTypes[type].catalog.filter(({ title }) => !used.has(title));
  }

  function matching(type, selected) {
    const candidates = available(type).filter((meal) => {
      return (!selected.flavor || selected.flavor === meal.flavor)
        && (!selected.cuisine || selected.cuisine === meal.cuisine);
    });
    const history = plan[day][type].history;
    const unseen = candidates.filter(({ id }) => !history.includes(id));
    return unseen.length ? unseen : candidates;
  }

  function message(text) {
    const toast = $("#toast");
    toast.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ""; }, 3900);
  }

  function swap(type, candidates) {
    if (!candidates.length) {
      message("这个组合暂时没有本周未安排的菜，换个口味或菜系试试。");
      return;
    }
    const slot = plan[day][type];
    slot.history = [...new Set([...slot.history, slot.id])];
    chooseMeal(type, candidates[Math.floor(Math.random() * candidates.length)], "reject");
  }

  function chooseMeal(type, meal, focusClass) {
    plan[day][type].id = meal.id;
    saved.weeks ??= {};
    delete saved.weeks[week];
    saved.weeks[week] = plan;
    save();
    renderDay();
    $(`.meal-card[data-kind="${type}"] .${focusClass}`).focus({ preventScroll: true });
    message(`${mealNames[type]}已换成${meal.title}`);
  }

  function showRecent(type) {
    const selectedDate = week + day * dayMs;
    $("#repeat-kicker").textContent = `换到${dayNames[day]} ${dateLabel(selectedDate)}`;
    $("#repeat-title").textContent = `前两天的${mealNames[type]}`;
    const otherWeek = day < 2 ? planForWeek(week - 7 * dayMs) : null;
    const options = [1, 2].map((daysAgo) => {
      const previousDate = selectedDate - daysAgo * dayMs;
      const previousDay = day - daysAgo;
      const earlierPlan = previousDay < 0 ? otherWeek : plan;
      const index = (previousDay + 7) % 7;
      const meal = dishes.get(earlierPlan[index][type].id);
      const isCurrent = meal.id === plan[day][type].id;
      const choice = button("", "outline repeat-option", () => {
        repeat.close();
        chooseMeal(type, meal, "recent");
      });
      choice.disabled = isCurrent;
      choice.append(
        element("span", { className: "small-text", text: `${dayNames[index]} ${dateLabel(previousDate)}${isCurrent ? " · 当前这餐" : ""}` }),
        element("strong", { text: meal.title }),
      );
      return choice;
    });
    $("#repeat-options").replaceChildren(...options);
    repeat.showModal();
  }

  function rejectMeal(type) {
    if (!plan[day][type].history.length) {
      swap(type, matching(type, {}));
      return;
    }
    filterType = type;
    preferences = { flavor: "", cuisine: "" };
    $("#filter-kicker").textContent = `更换${mealNames[type]}`;
    renderOptions();
    filter.showModal();
  }

  function renderOptions() {
    const candidates = available(filterType);
    for (const key of ["flavor", "cuisine"]) {
      const other = key === "flavor" ? "cuisine" : "flavor";
      const catalogValues = new Set(mealTypes[filterType].catalog.map((meal) => meal[key]));
      const ordered = key === "cuisine" ? cuisineOrder.filter((value) => catalogValues.has(value)) : [];
      const values = ["", ...new Set([...ordered, ...catalogValues])];
      const container = $(`#${key}-options`);
      container.replaceChildren(...values.map((value, index) => {
        const choice = button(value || "都可以", "", () => {
          preferences[key] = value;
          renderOptions();
          container.children[index].focus({ preventScroll: true });
        });
        choice.setAttribute("aria-pressed", preferences[key] === value);
        choice.disabled = Boolean(value) && !candidates.some((meal) =>
          meal[key] === value && (!preferences[other] || meal[other] === preferences[other]));
        return choice;
      }));
    }
    const count = matching(filterType, preferences).length;
    $("#filter-count").textContent = count
      ? `当前有 ${count} 道可换，优先给你没看过的搭配。`
      : "这个组合暂时没有本周未安排的菜，试试调整筛选。";
    $("#apply-filter").disabled = !count;
  }

  function list(items, ordered = false) {
    const result = element(ordered ? "ol" : "ul");
    result.append(...items.map((text) => element("li", { text })));
    return result;
  }

  function recipeContent(body, meal) {
    if (meal.tools?.length) {
      const tools = element("div", { className: "tool-pills" });
      tools.append(...meal.tools.map((text) => element("span", { text })));
      body.append(tools);
    }
    if (meal.prep) {
      body.append(element("p", { className: "callout prep-note", text: meal.prep }));
    }
    if (meal.shopping?.length) {
      body.append(element("h3", { text: "盒马搜索词" }));
      const shopping = element("ul", { className: "shopping-terms" });
      for (const term of meal.shopping) {
        const item = element("li");
        item.append(button(term, "outline", (event) => copy(term, event.currentTarget, "已复制")));
        shopping.append(item);
      }
      body.append(shopping, element("p", { className: "small-text", text: "点一个词即可复制。打开盒马搜索，按当天门店库存选购。" }));
    }
    if (meal.ingredients?.length) {
      body.append(element("h3", { text: detailType === "dinner" ? "准备食材 · 1 人份" : "准备食材" }), list(meal.ingredients));
      if (detailType === "dinner" && meal.ingredients.some((item) => /茶匙|汤匙/.test(item))) {
        body.append(element("p", { className: "small-text", text: "量勺换算：1 茶匙约 5 毫升，1 汤匙约 15 毫升。" }));
      }
    }
    if (meal.steps?.length) {
      body.append(element("h3", { text: "做法" }));
      if (meal.tools?.includes("蒸锅")) {
        body.append(element("p", { className: "small-text", text: "用电蒸锅时选蒸煮档，等蒸汽稳定后开始计时。" }));
      }
      body.append(list(meal.steps, true));
    }
    if (meal.tip) body.append(element("p", { className: "callout", text: meal.tip }));
  }

  function copy(text, trigger, done) {
    const initial = trigger.dataset.originalLabel ?? trigger.textContent;
    trigger.dataset.originalLabel = initial;
    if (!navigator.clipboard?.writeText) {
      copyWithSelection(text, trigger, initial, done);
      return;
    }
    navigator.clipboard.writeText(text)
      .then(() => copyFeedback(trigger, done, initial))
      .catch(() => copyWithSelection(text, trigger, initial, done));
  }

  function copyFeedback(trigger, text, initial) {
    trigger.textContent = text;
    setTimeout(() => {
      if (trigger.isConnected) trigger.textContent = initial;
    }, 1800);
  }

  function copyWithSelection(text, trigger, initial, done) {
    const field = element("textarea");
    field.value = text;
    detail.append(field);
    field.focus();
    field.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      // The selected text is available for manual copying.
    }
    if (!copied) {
      field.setAttribute("aria-label", "长按复制");
      field.className = "manual-copy";
      field.readOnly = true;
      field.scrollIntoView({ block: "nearest" });
      copyFeedback(trigger, "请在文本框长按复制", initial);
      detail.addEventListener("close", () => field.remove(), { once: true });
      return;
    }
    copyFeedback(trigger, done, initial);
    field.remove();
    trigger.focus();
  }

  function phoneSearchCenter({ longitude, latitude }) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return "";
    if (longitude < 72.004 || longitude > 137.8347 || latitude < 0.8293 || latitude > 55.8271) {
      return `${longitude.toFixed(6)},${latitude.toFixed(6)}`;
    }

    // AMap's mainland China search uses GCJ-02, while the browser returns WGS84.
    const pi = Math.PI;
    const x = longitude - 105;
    const y = latitude - 35;
    const wave = (20 * Math.sin(6 * x * pi) + 20 * Math.sin(2 * x * pi)) * 2 / 3;
    const root = Math.sqrt(Math.abs(x));
    const north = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * root + wave
      + (20 * Math.sin(y * pi) + 40 * Math.sin(y * pi / 3)
        + 160 * Math.sin(y * pi / 12) + 320 * Math.sin(y * pi / 30)) * 2 / 3;
    const east = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * root + wave
      + (20 * Math.sin(x * pi) + 40 * Math.sin(x * pi / 3)
        + 150 * Math.sin(x * pi / 12) + 300 * Math.sin(x * pi / 30)) * 2 / 3;
    const radians = latitude * pi / 180;
    const eccentricity = 0.00669342162296594323;
    const curvature = 1 - eccentricity * Math.sin(radians) ** 2;
    const radius = 6378245 / Math.sqrt(curvature);
    const lat = latitude + north * 180 / (radius * (1 - eccentricity) / curvature * pi);
    const lng = longitude + east * 180 / (radius * Math.cos(radians) * pi);
    return `${lng.toFixed(6)},${lat.toFixed(6)}`;
  }

  function resetPhoneLocation() {
    locationRequest = null;
    locationFeedback = "";
    phoneCenter = "";
  }

  function requestPhoneLocation() {
    if (locationRequest) return;
    const request = {};
    locationRequest = request;
    locationFeedback = "正在获取手机位置…";
    renderDetail();

    const finish = (center, feedback) => {
      if (locationRequest !== request || !detail.open || detailType !== "lunch") return;
      locationRequest = null;
      phoneCenter = center;
      locationFeedback = feedback;
      renderDetail();
      $("#phone-location").focus({ preventScroll: true });
    };
    if (!navigator.geolocation) {
      finish("", "这个浏览器无法申请定位。你可以选一个常用地点。");
      return;
    }
    const failures = {
      1: "定位权限未开启。可在手机的浏览器或系统设置里允许定位，也可以选常用地点。",
      2: "暂时无法确定位置。可以重试，或选一个常用地点。",
      3: "定位超时。可以重试，或选一个常用地点。",
    };
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const center = phoneSearchCenter(coords);
          finish(center, center ? "已使用手机定位。" : failures[2]);
        },
        ({ code }) => finish("", failures[code] || failures[2]),
        { enableHighAccuracy: true, maximumAge: 60000, timeout: 12000 },
      );
    } catch {
      finish("", failures[2]);
    }
  }

  function lunchContent(body, meal) {
    const place = places.find(({ id }) => id === placeId);
    body.append(element("h3", { text: "今天在哪儿吃？" }));
    const options = element("div", { className: "options" });
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", "选择午餐地点");
    options.append(...places.map((item) => {
      const option = button(item.label, "", () => {
        resetPhoneLocation();
        placeId = item.id;
        save();
        renderDetail();
        $("[data-place='" + item.id + "']").focus({ preventScroll: true });
      });
      option.dataset.place = item.id;
      option.setAttribute("aria-pressed", !phoneCenter && item.id === placeId);
      return option;
    }));
    const phone = button(locationRequest ? "定位中…" : phoneCenter ? "更新手机定位" : "使用手机定位", "", requestPhoneLocation);
    phone.id = "phone-location";
    phone.disabled = Boolean(locationRequest);
    phone.setAttribute("aria-pressed", Boolean(phoneCenter));
    options.append(phone);
    body.append(options);
    if (locationFeedback) {
      const feedback = element("p", { className: "small-text location-status", text: locationFeedback });
      feedback.setAttribute("role", "status");
      body.append(feedback);
    }
    const info = element("p", { className: "small-text location-info" });
    if (phoneCenter) {
      info.textContent = "点击高德搜索时，会用本次手机位置查询附近。点外卖时请在外卖 App 核对收货地址。";
    } else {
      info.append(document.createTextNode(place.address + " "), externalLink("查看地标", place.mapUrl));
      if (place.addressSource) info.append(document.createTextNode(" · "), externalLink("地址来源", place.addressSource));
    }
    const query = meal.orderQuery || meal.title;
    const map = new URL("https://uri.amap.com/search");
    map.search = new URLSearchParams({ keyword: query, center: phoneCenter || place.center, view: "list" });
    if (!phoneCenter) map.searchParams.set("city", "440100");
    const links = element("div", { className: "order-links" });
    links.append(
      button("复制外卖搜索词", "primary", (event) => copy(query, event.currentTarget, "搜索词已复制")),
      externalLink(phoneCenter ? "高德搜当前位置附近" : place.searchLabel || "高德搜附近", map, "outline"),
    );
    body.append(info, element("h3", { text: "外卖搜索词" }),
      element("p", { text: query }), links);
    if (meal.orderNote) body.append(element("p", { className: "callout", text: meal.orderNote }));

    const note = element("div", { className: "order-note" });
    note.append(element("h3", { text: "给店家的备注" }), element("p", { text: safetyNote }),
      element("p", { className: "small-text", text: "如果汤底、馅料或腌料已经调好，点单前请先问店家能否去掉。" }));
    const noteLinks = element("div", { className: "order-links" });
    noteLinks.append(button("复制下单备注", "outline", (event) => copy(safetyNote, event.currentTarget, "备注已复制")));
    note.append(noteLinks);
    body.append(note);

    if (phoneCenter) return;
    body.append(element("h3", { text: "附近门店参考" }),
      element("p", { className: "small-text", text: "下列门店可作备选，营业、菜单和配送范围以当天平台显示为准。" }));
    for (const restaurant of place.restaurants) {
      const card = element("div", { className: "place-card" });
      card.append(externalLink(restaurant.name, restaurant.url), element("p", { className: "small-text", text: restaurant.detail }));
      body.append(card);
    }
  }

  function renderDetail() {
    const meal = dishes.get(plan[day][detailType].id);
    const time = meal.minutes ? ` · 约 ${meal.minutes} 分钟` : "";
    $("#detail-kicker").textContent = `${dayNames[day]} · ${mealTypes[detailType].label}${time}`;
    $("#detail-title").textContent = meal.title;
    const body = $("#detail-body");
    body.replaceChildren(element("p", { className: "detail-description", text: meal.description }));
    if (detailType === "lunch") lunchContent(body, meal);
    else recipeContent(body, meal);
  }

  function showDetail(type) {
    detailType = type;
    renderDetail();
    detail.scrollTop = 0;
    detail.showModal();
  }

  document.querySelectorAll("[data-week]").forEach((node) => {
    node.addEventListener("click", () => setWeek(week + Number(node.dataset.week) * 7 * dayMs));
  });
  document.querySelectorAll("[data-open]").forEach((node) => {
    node.addEventListener("click", () => showDetail(node.dataset.open));
  });
  $("#this-week").addEventListener("click", () => {
    setWeek(currentWeek);
    $("#week-days").children[day].focus({ preventScroll: true });
  });
  $("#apply-filter").addEventListener("click", () => {
    const candidates = matching(filterType, preferences);
    if (!candidates.length) return;
    filter.close();
    swap(filterType, candidates);
  });
  detail.addEventListener("close", () => {
    if (!locationRequest) return;
    locationRequest = null;
    locationFeedback = "";
  });
  for (const dialog of [detail, filter, repeat]) {
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  setWeek(currentWeek);
})();
