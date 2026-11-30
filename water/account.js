const lastUsernameKey = "yunyun-water:last-username";
const registrationPasswordMin = 8;
const registrationPasswordMax = 20;
const registrationPasswordHint = `密码长度为 ${registrationPasswordMin}–${registrationPasswordMax} 个字符。`;

const modeLabels = {
  login: { heading: "登录打卡账号", submit: "登录", passwordAutocomplete: "current-password" },
  register: { heading: "注册打卡账号", submit: "注册", passwordAutocomplete: "new-password" }
};

export function mountAccount(container, { readAccount, onLogin, onRegister, onLogout }) {
  container.innerHTML = `
    <div class="water-account-bar">
      <div class="water-account-intro">
        <span class="water-account-icon" aria-hidden="true"></span>
        <div class="water-account-copy">
          <p class="water-account-title">打卡账号</p>
          <p class="water-account-description" data-account-description></p>
        </div>
      </div>
      <div class="water-account-actions" data-account-guest>
        <button class="water-account-primary" type="button" data-account-open="login" aria-controls="water-account-form" aria-expanded="false">登录</button>
        <button type="button" data-account-open="register" aria-controls="water-account-form" aria-expanded="false">注册</button>
      </div>
      <button type="button" data-account-logout hidden>退出登录</button>
    </div>
    <form class="water-account-form" id="water-account-form" aria-labelledby="water-account-form-title" hidden>
      <div class="water-account-form-head">
        <h2 id="water-account-form-title"></h2>
        <button type="button" data-account-cancel>取消</button>
      </div>
      <p class="water-account-hint" id="water-account-signup-hint" hidden>云云可以填 yunyun，密码自己设置。用其他用户名会创建独立的打卡账号。</p>
      <div class="water-account-fields">
        <label for="water-account-username">用户名
          <input id="water-account-username" name="username" type="text" placeholder="yunyun" autocomplete="username" autocapitalize="none" spellcheck="false" required>
        </label>
        <label for="water-account-password">密码
          <input id="water-account-password" name="password" type="password" autocomplete="current-password" required>
        </label>
      </div>
      <p class="water-account-hint" id="water-account-password-hint" hidden>${registrationPasswordHint}</p>
      <button class="water-account-primary" type="submit" data-account-submit></button>
    </form>
    <p class="water-account-error" data-account-error role="alert" hidden></p>
    <p class="water-account-visually-hidden" data-account-status role="status" aria-atomic="true"></p>
  `;

  const description = container.querySelector("[data-account-description]");
  const guest = container.querySelector("[data-account-guest]");
  const loginButton = container.querySelector('[data-account-open="login"]');
  const registerButton = container.querySelector('[data-account-open="register"]');
  const logout = container.querySelector("[data-account-logout]");
  const cancel = container.querySelector("[data-account-cancel]");
  const form = container.querySelector("form");
  const title = form.querySelector("h2");
  const hint = form.querySelector("#water-account-signup-hint");
  const passwordHint = form.querySelector("#water-account-password-hint");
  const username = form.elements.namedItem("username");
  const password = form.elements.namedItem("password");
  const submit = form.querySelector("[data-account-submit]");
  const errorNotice = container.querySelector("[data-account-error]");
  const status = container.querySelector("[data-account-status]");
  let mode = null;
  let busy = false;

  function rememberUsername(value) {
    try {
      localStorage.setItem(lastUsernameKey, value);
    } catch {
      // Sign-in remains available when browser storage is disabled.
    }
  }

  function rememberedUsername() {
    try {
      return localStorage.getItem(lastUsernameKey) || "";
    } catch {
      return "";
    }
  }

  function showError(message = "") {
    errorNotice.textContent = message;
    errorNotice.hidden = message === "";
  }

  function syncControls() {
    loginButton.setAttribute("aria-expanded", String(mode === "login"));
    registerButton.setAttribute("aria-expanded", String(mode === "register"));
    form.setAttribute("aria-busy", String(busy));
    for (const control of [loginButton, registerButton, logout, cancel, username, password, submit]) {
      control.disabled = busy;
    }
    if (mode) submit.textContent = busy ? "请稍候…" : modeLabels[mode].submit;
  }

  function closeForm(restoreFocus = false) {
    const previousMode = mode;
    mode = null;
    form.hidden = true;
    form.reset();
    showError();
    syncControls();
    if (restoreFocus && previousMode) {
      (previousMode === "login" ? loginButton : registerButton).focus();
    }
  }

  function openForm(nextMode) {
    if (busy) return;
    if (mode === nextMode) {
      closeForm(true);
      return;
    }
    const labels = modeLabels[nextMode];
    mode = nextMode;
    form.reset();
    form.hidden = false;
    title.textContent = labels.heading;
    password.autocomplete = labels.passwordAutocomplete;
    const isRegister = mode === "register";
    hint.hidden = !isRegister;
    passwordHint.hidden = !isRegister;
    if (isRegister) {
      username.setAttribute("aria-describedby", hint.id);
      password.setAttribute("aria-describedby", passwordHint.id);
    } else {
      username.removeAttribute("aria-describedby");
      password.removeAttribute("aria-describedby");
      username.value = rememberedUsername();
    }
    showError();
    syncControls();
    (username.value ? password : username).focus();
  }

  function refresh() {
    const account = readAccount();
    const signedIn = Boolean(account?.username);
    description.textContent = signedIn ? account.username : "登录后同步打卡和兑换记录。";
    guest.hidden = signedIn;
    logout.hidden = !signedIn;
    if (signedIn && mode) closeForm();
    syncControls();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !mode) return;
    const action = mode === "register" ? onRegister : onLogin;
    const name = username.value.trim();
    if (!name) {
      showError("请输入用户名。");
      username.focus();
      return;
    }
    const providedPassword = password.value;
    if (mode === "register") {
      const length = Array.from(providedPassword).length;
      if (length < registrationPasswordMin || length > registrationPasswordMax) {
        showError(registrationPasswordHint);
        password.focus();
        return;
      }
    }
    let succeeded = false;
    showError();
    status.textContent = "";
    busy = true;
    syncControls();
    try {
      await action(name, providedPassword);
      rememberUsername(readAccount()?.username || name);
      closeForm();
      status.textContent = "已登录打卡账号。";
      succeeded = true;
    } catch (error) {
      showError(error?.message || "暂时无法登录，请稍后重试。");
      password.value = "";
    } finally {
      busy = false;
      refresh();
      (succeeded ? logout : password).focus();
    }
  });

  logout.addEventListener("click", async () => {
    if (busy) return;
    let succeeded = false;
    busy = true;
    showError();
    status.textContent = "";
    syncControls();
    try {
      await onLogout();
      status.textContent = "已退出打卡账号。";
      succeeded = true;
    } catch (error) {
      showError(error?.message || "暂时无法退出，请稍后重试。");
    } finally {
      busy = false;
      refresh();
      (succeeded ? loginButton : logout).focus();
    }
  });

  loginButton.addEventListener("click", () => openForm("login"));
  registerButton.addEventListener("click", () => openForm("register"));
  cancel.addEventListener("click", () => closeForm(true));
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !busy) closeForm(true);
  });
  refresh();
  return { refresh };
}
