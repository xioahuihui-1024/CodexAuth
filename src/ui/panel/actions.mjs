import { closeMenu, menuOpen, wireMenus } from "./menus.mjs";
import { api, t } from "../shared/ui.mjs";
import { renderAccounts, toggleAccountDetails } from "./accounts.mjs";
import { els, state } from "./context.mjs";
import { loadDashboard } from "./dashboard.mjs";
import { showToast, withAction } from "./feedback.mjs";

function withMenuAccount(action) {
  const account = state.snapshot?.accounts.find((item) => item.id === state.menuAccountId);
  closeMenu(els.accountMenu);
  if (account) action(account);
}

export function wireAccountActions({ render, refresh }) {
  async function openAccountEnvironment(account, button) {
    const email = String(account.email || "").trim();
    if (!email) {
      showToast(t("该账号没有可用于匹配环境的邮箱。"));
      return;
    }
    const key = "capy.browser.v1";
    let profiles = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      if (Array.isArray(parsed)) profiles = parsed.filter(profile => profile && typeof profile.name === "string" && typeof profile.id === "string");
    } catch { /* Recreate a clean list if stored data is damaged. */ }
    let profile = profiles.find(item => item.name.trim().toLowerCase() === email.toLowerCase());
    try {
      if (profile?.archived) {
        profile = { ...profile, archived: false };
        localStorage.setItem(key, JSON.stringify(profiles.map(item => item.id === profile.id ? profile : item)));
      } else if (!profile) {
        profile = { id: crypto.randomUUID(), name: email };
        localStorage.setItem(key, JSON.stringify([profile, ...profiles]));
      }
    } catch {
      showToast(t("无法保存浏览器环境。"));
      return;
    }
    await withAction(button, t("打开中"), async () => {
      await api.openWorkspace(profile.id);
      showToast(t("已打开该账号的浏览器环境"));
    });
  }

  async function switchToAccount(account, button) {
    await withAction(button, t("切换中"), async () => {
      const snapshot = await api.switchAccount(account.id, {
        restartCodex: els.restartAfterSwitch.checked,
      });
      if (snapshot?.canceled) return;
      render(snapshot);
      if (state.activePage === "usage") await loadDashboard();
      showToast(els.restartAfterSwitch.checked ? t("已切换并重启 Codex App") : t("已切换账号"));
    });
  }

  function confirmAccount(title, message, action, destructive = false) {
    const ok = document.getElementById("confirmOk");
    ok.className = destructive ? "danger-btn" : "primary-btn";
    ok.dataset.i18n = action;
    ok.textContent = t(action);
    els.confirmTitle.textContent = t(title);
    els.confirmBody.textContent = message;
    els.confirmDialog.returnValue = "";
    els.confirmDialog.showModal();
    els.confirmDialog.querySelector('[value="cancel"]').focus();
    return new Promise(resolve => {
      els.confirmDialog.addEventListener("close", () => resolve(els.confirmDialog.returnValue === "ok"), { once: true });
    });
  }

  async function reauthAccount(account, button) {
    const confirmText = account.isActive
      ? t("重新登录 {0}？\n\n会备份并清除当前 Codex 登录，然后重启 Codex。", account.displayName)
      : t("重新登录 {0}？\n\n会在浏览器打开官方登录页，完成后自动更新凭证，不会中断当前 Codex。", account.displayName);
    if (!await confirmAccount("重新登录", confirmText, "重新登录")) return;
    await withAction(button, t("打开中"), async () => {
      const snapshot = await api.reauthAccount(account.id, account.isActive === true);
      render(snapshot);
      showToast(account.isActive ? t("已打开 Codex 官方登录流程") : t("已在浏览器打开官方登录，当前 Codex 不受影响"));
    });
  }

  const toggleDisabled = document.querySelector("#toggleDisabledBtn");
  async function setDisabled(account, button) {
    const disabled = !account.disabled;
    if (disabled && account.isActive) return showToast(t("请先切换到其他账号，再禁用当前账号。"));
    if (disabled && !await confirmAccount("禁用账号", t("禁用 {0} 后将暂停额度刷新和账号切换。保留本地数据，可在「已禁用」中恢复。", account.displayName), "禁用账号")) return;
    await withAction(button, t("保存中"), async () => {
      const snapshot = await api.updateAccount(account.id, { disabled });
      render(snapshot);
      showToast(disabled ? t("已禁用账号") : t("已启用账号"));
    });
    if (state.snapshot) renderAccounts(state.snapshot);
  }
  toggleDisabled.onclick = () => withMenuAccount(account => setDisabled(account, toggleDisabled));

  async function renameAccount(account) {
    state.pendingRename = account;
    els.renameDialog.returnValue = "";
    els.renameInput.value = account.displayName;
    els.renameDialog.showModal();
    window.setTimeout(() => {
      els.renameInput.focus();
      els.renameInput.select();
    }, 0);
  }

  async function commitRename() {
    const account = state.pendingRename;
    state.pendingRename = null;
    if (!account) return;
    const nextName = els.renameInput.value.trim();
    if (!nextName || nextName === account.displayName) return;
    await withAction(els.renameOk, t("保存中"), async () => {
      const snapshot = await api.updateAccount(account.id, { displayName: nextName });
      render(snapshot);
      showToast(t("已重命名"));
    });
  }

  async function confirmDelete(account) {
    const message = account.isActive
      ? t("删除 {0} 的本地凭证，并退出当前登录、重启 Codex。再次使用需重新登录。", account.displayName)
      : t("删除 {0} 的本地凭证。再次使用需重新登录。", account.displayName);
    if (!await confirmAccount("删除账号", message, "删除", true)) return;
    const snapshot = await api.deleteAccount(account.id, account.isActive === true);
    render(snapshot);
    showToast(t("已删除本地账号"));
  }

  async function restartAgent() {
    const isGravity = ["gravity", "gravityUsage"].includes(state.activePage) && api.gravityRestart;
    await withAction(els.restartBtn, t("重启中"), async () => {
      if (isGravity) {
        await api.gravityRestart();
        showToast(t("已重启 Antigravity"));
      } else {
        await api.restartCodex();
        showToast(t("已发送重启命令"));
      }
    });
  }

  els.accountList.addEventListener("click", event => {
    const button = event.target.closest("[data-account-action]");
    if (!button || button.disabled) return;
    const id = button.closest(".account-card").dataset.accountId;
    const account = state.snapshot?.accounts.find(item => item.id === id);
    if (!account) return;
    switch (button.dataset.accountAction) {
      case "reset-credit": {
        const accountLabel = [account.displayName,account.email].filter(Boolean).join(" · ");
        const expected = Math.floor(account.quotaSnapshot.weekly.resetsAt);
        confirmAccount("使用重置卡", t("为 {0} 消耗 1 张重置卡？此操作无法撤销。", accountLabel), "确认使用").then(ok => {
          if (ok) withAction(button,t("查询中…"),async () => {
            try { await api.useResetCard(id,expected); showToast(t("额度已恢复")); }
            finally { await refresh(true); }
          });
        });
        break;
      }
      case "details":
        toggleAccountDetails(id);
        break;
      case "more":
        state.menuAccountId = id;
        els.accountDetailsBtn.textContent = state.expandedAccountId === id ? t("收起详情") : t("查看详情");
        els.reauthAccountBtn.hidden = Boolean(account.needsReauth || account.disabled);
        toggleDisabled.textContent = account.disabled ? t("启用账号") : t("禁用账号");
        toggleDisabled.disabled = Boolean(account.isActive && !account.disabled);
        toggleDisabled.title = toggleDisabled.disabled ? t("请先切换到其他账号，再禁用当前账号。") : "";
        break;
      case "primary":
        if (account.disabled) setDisabled(account, button);
        else if (account.needsReauth) reauthAccount(account, button);
        else if (!account.isActive) switchToAccount(account, button);
        break;
      case "refresh":
        withAction(button, t("查询中…"), async () => {
          const result = await api.checkAccountQuota(id);
          await refresh(true);
          showToast(result.reason);
        });
        break;
      case "open-environment":
        openAccountEnvironment(account, button);
        break;
    }
  });
  wireMenus();
  els.accountMenu.addEventListener("toggle", () => {
    if (!menuOpen(els.accountMenu) && state.accountsRenderDeferred && state.snapshot) renderAccounts(state.snapshot);
  });
  els.accountList.addEventListener("scroll", () => closeMenu(els.accountMenu));
  els.accountDetailsBtn.addEventListener("click", () => withMenuAccount((account) => {
    toggleAccountDetails(account.id);
    [...els.accountList.children].find((item) => item.dataset.accountId === account.id)?.querySelector(".account-expand-cue")?.focus();
  }));
  els.renameAccountBtn.addEventListener("click", () => withMenuAccount(renameAccount));
  els.reauthAccountBtn.addEventListener("click", () => withMenuAccount(account => {
    const row = [...els.accountList.children].find(item => item.dataset.accountId === account.id);
    reauthAccount(account, row?.querySelector(".account-more") || els.reauthAccountBtn);
  }));
  els.deleteAccountBtn.addEventListener("click", () => withMenuAccount(account => confirmDelete(account).catch(error => showToast(error.message))));
  els.restartBtn.addEventListener("click", () => restartAgent());
  els.renameDialog.addEventListener("close", () => {
    if (els.renameDialog.returnValue === "ok") {
      commitRename().catch((error) => showToast(error.message));
    } else {
      state.pendingRename = null;
    }
  });
  els.renameInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    els.renameDialog.close("ok");
  });
}
