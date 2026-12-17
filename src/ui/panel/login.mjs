import { api, t } from "../shared/ui.mjs";
import { els, state } from "./context.mjs";
import { loadDashboard } from "./dashboard.mjs";
import { showToast, withAction } from "./feedback.mjs";

let deviceRequest;
function renderDevice(login) {
  const request = login.state === "waiting" && login.deviceRequest;
  if (request && request === deviceRequest) return;
  deviceRequest = request;
  els.deviceLoginCode.hidden = true;
  els.deviceLoginCode.textContent = "";
  if (!request) return;
  api.getDeviceLogin().then(({url, code}) => {
    if (deviceRequest !== request) return;
    els.deviceLoginCode.textContent = url + "   " + code;
    els.deviceLoginCode.hidden = false;
  }).catch(() => {
    if (deviceRequest !== request) return;
    deviceRequest = undefined;
    showToast(t("设备码不可用，请取消后重试"));
  });
}

export function renderAccountLogin(login = {}) {
  const busy = ["starting", "waiting", "importing"].includes(login.state);
  const wasBusy = ["starting", "waiting", "importing"].includes(state.accountLoginState);
  if (wasBusy && login.state === "done") {
    showToast(login.reauthMismatch ? t("登录的是其他账号，原账号仍需重新登录") : t("登录已完成"));
  }
  if (wasBusy && login.state === "cancelled") showToast(t("已取消登录"));
  state.accountLoginState = login.state || "idle";
  els.deviceLoginBtn.disabled = busy;
  els.loginAccountBtn.disabled = busy;
  els.loginAccountBtn.textContent = busy ? t("等待登录完成…") : t("登录新账号");
  els.importBtn.disabled = busy;
  els.accountLoginPanel.hidden = !busy && login.state !== "error";
  const labels = {
    starting: t("正在打开登录页…"),
    waiting: login.reauthLabel ? t("请在浏览器登录 {0}", login.reauthLabel) : t("请在浏览器完成登录"),
    importing: t("正在保存账号…"),
  };
  els.accountLoginStatus.textContent = labels[login.state] || t((login.message || "").replace("登录并添加", "添加账号"));
  if (login.deviceRequest) els.accountLoginStatus.textContent = t("在自己的另一台设备打开下方地址，输入设备码。请勿分享设备码。");
  if (login.inWorkspace) els.accountLoginStatus.textContent = t("请在浏览器工作区完成设备授权");
  renderDevice(login);
  if (busy && els.addAccountDialog.open) els.addAccountDialog.close();
  els.copyAccountLoginBtn.hidden = login.state !== "waiting" || login.canOpen !== true;
  els.openAccountLoginBtn.hidden = login.canOpen !== true;
  els.cancelAccountLoginBtn.hidden = login.canCancel !== true;
}

export function wireLogin(render) {
  async function importCurrent() {
    await withAction(els.importBtn, t("保存中"), async () => {
      const snapshot = await api.importCurrent(els.displayNameInput.value);
      els.displayNameInput.value = "";
      render(snapshot);
      els.addAccountDialog.close();
      if (state.activePage === "usage") await loadDashboard();
      showToast(t("已保存当前登录"));
    });
  }

  async function loginAccount(device = false) {
    els.deviceLoginBtn.disabled = true;
    els.loginAccountBtn.disabled = true;
    try {
      const status = await api.loginAccount(els.displayNameInput.value, device ? "device" : els.manualBrowser.checked);
      els.displayNameInput.value = "";
      renderAccountLogin(status);
    }
    catch (error) { els.deviceLoginBtn.disabled = false; els.loginAccountBtn.disabled = false; showToast(error.message); }
  }

  els.addAccountBtn.addEventListener("click", () => els.addAccountDialog.showModal());
  els.importBtn.addEventListener("click", () => importCurrent());
  els.loginAccountBtn.addEventListener("click", () => loginAccount());
  els.deviceLoginBtn.addEventListener("click", () => loginAccount(true));
  els.cancelAccountLoginBtn.addEventListener("click", async () => {
    try { renderAccountLogin(await api.cancelAccountLogin()); } catch (error) { showToast(error.message); }
  });
  els.copyAccountLoginBtn.addEventListener("click", async () => {
    els.copyAccountLoginBtn.disabled = true;
    try {
      const url = await api.getAccountLoginLink();
      if (state.accountLoginState !== "waiting") return;
      await navigator.clipboard.writeText(url);
      showToast(t("登录链接已复制，请在本机浏览器打开"));
    } catch {
      showToast(t("复制失败，请确认登录仍在等待并重试"));
    } finally {
      els.copyAccountLoginBtn.disabled = false;
    }
  });
  els.openAccountLoginBtn.addEventListener("click", async () => {
    try { renderAccountLogin(await api.openAccountLogin()); } catch (error) { showToast(error.message); }
  });
}
