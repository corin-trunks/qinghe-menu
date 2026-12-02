export function mountAccount(container, { onLogin, onLogout }) {
  const description = container.querySelector("[data-account-description]");
  const logout = container.querySelector("[data-account-logout]");
  const form = container.querySelector("form");
  const username = form.elements.namedItem("username");
  const password = form.elements.namedItem("password");
  const submit = form.querySelector('button[type="submit"]');
  const errorNotice = container.querySelector("[data-account-error]");
  const status = container.querySelector("[data-account-status]");
  let busy = false;

  function showError(message = "") {
    errorNotice.textContent = message;
    errorNotice.hidden = message === "";
  }

  function setBusy(value) {
    busy = value;
    form.setAttribute("aria-busy", String(value));
    for (const control of [logout, username, password, submit]) control.disabled = value;
    submit.textContent = value ? "请稍候…" : "登录";
  }

  function refresh({ account, awaitingVerification }) {
    description.textContent = account?.username ?? "登录后查看打卡和兑换记录。";
    form.hidden = Boolean(account || awaitingVerification);
    logout.hidden = !form.hidden;
    logout.textContent = account ? "退出登录" : "重新登录";
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || form.hidden) return;
    const name = username.value.trim();
    if (!name) {
      showError("请输入用户名。");
      username.focus();
      return;
    }
    const providedPassword = password.value;
    let verified = false;
    showError();
    status.textContent = "";
    setBusy(true);
    try {
      verified = await onLogin(name, providedPassword);
      form.reset();
      if (verified) status.textContent = "已登录打卡账号。";
    } catch (error) {
      showError(error?.message || "暂时无法登录，请稍后重试。");
      password.value = "";
    } finally {
      setBusy(false);
      if (verified) logout.focus();
      else if (!form.hidden) (username.value ? password : username).focus();
    }
  });

  logout.addEventListener("click", async () => {
    if (busy || logout.hidden) return;
    showError();
    status.textContent = "";
    form.reset();
    setBusy(true);
    try {
      await onLogout();
      status.textContent = "已退出打卡账号。";
    } catch (error) {
      showError(error?.message || "已在这台设备退出登录，暂时无法确认服务器是否结束会话。");
    } finally {
      setBusy(false);
      if (!form.hidden) username.focus();
    }
  });

  submit.disabled = false;
  return { refresh, showError };
}
