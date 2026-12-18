import { chooseGroup } from "./planning.mjs";
import { closeMenu } from "./menus.mjs";
import { api, t } from "../shared/ui.mjs";
import { els, state } from "./context.mjs";
import { showToast, withAction } from "./feedback.mjs";

const upgrade = id => document.getElementById("upgrade" + id);
const welcomeKey = "capyswitch.welcome.0.3";
let shown = false;
let importing = false;
let complete = false;

function showUpgrade(legacy) {
  const available = Boolean(legacy?.available);
  complete = !available;
  upgrade("Status").textContent = !available ? t("欢迎使用 CapySwitch")
    : legacy.invalid ? t("旧版账号索引无法读取，请在 CodexAuth 中检查后重试。")
    : t("发现 {0} 个 CodexAuth 账号", legacy.count);
  const notes = [];
  if (!available) notes.push(t("在账号页添加账号，或保存本机已有的登录。"));
  else {
    if (legacy.count > legacy.newCount) {
      notes.push(t("预计新增 {0} 个，保留 {1} 个。", legacy.newCount, legacy.count - legacy.newCount));
    }
    if (legacy.hasCurrent) notes.push(t("当前登录保持不变。"));
    if (api.platform === "darwin") notes.push(t("请在系统提示时允许访问钥匙串。"));
    if (legacy.autoSwitch) notes.push(t("沿用自动切换设置时，Antigravity 也会自动切号，但不会续任务。"));
  }
  upgrade("Detail").textContent = notes.join(" ");
  upgrade("Startup").hidden = true;
  upgrade("Error").hidden = true;
  upgrade("Later").hidden = !available;
  upgrade("Later").textContent = t("稍后再说");
  upgrade("Action").textContent = !available ? t("开始使用")
    : legacy.count ? t("一键导入 {0} 个账号", legacy.count) : t("从本机 CodexAuth 导入");
  upgrade("Dialog").showModal();
}

export function renderLegacyImport(snapshot) {
  const legacy = snapshot?.legacyCodexAuth;
  const available = Boolean(legacy?.available && api.importCodexAuth);
  if (els.importCodexAuthBtn) els.importCodexAuthBtn.hidden = !available;
  if (!shown && snapshot?.showUpgrade) {
    shown = true;
    let seen = false;
    try { seen = localStorage.getItem(welcomeKey) === "seen"; } catch { /* once this session */ }
    if (!seen && !document.querySelector("dialog[open]")) showUpgrade(legacy);
  }
  const showBanner = available && !legacy.completed && (legacy.newCount > 0 || legacy.invalid || legacy.failedCount || legacy.hasCurrent);
  if (els.legacyCodexBanner) {
    els.legacyCodexBanner.hidden = !showBanner;
    if (showBanner && els.legacyCodexTitle) {
      els.legacyCodexTitle.textContent = legacy.invalid ? t("旧版账号索引无法读取，请在 CodexAuth 中检查后重试。")
        : legacy.failedCount ? t("有 {0} 个账号未导入", legacy.failedCount)
        : t("发现 {0} 个 CodexAuth 账号", legacy.count);
    }
  }
}

function openNames(accounts, gravity, render) {
  const dialog = document.createElement("dialog");
  dialog.className = "name-editor";
  function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = t(text);
    if (cls) el.className = cls;
    parent.append(el);
    return el;
  }
  add(dialog, "h2", "批量重命名");
  const tools = add(dialog,"div","","name-tools");
  const select = add(tools,"input");
  select.type = "checkbox";
  select.checked = true;
  select.setAttribute("aria-label",t("全选"));
  add(tools,"span","起始编号");
  const start = add(tools,"input");
  start.value = "000";
  start.maxLength = 8;
  start.inputMode = "numeric";
  const fill = add(tools,"button","重新编号","ghost-btn");
  const list = add(dialog,"div","","name-list");
  const rows = accounts.map(a => {
    const row = add(list,"div");
    const check = add(row,"input");
    check.type = "checkbox";
    check.checked = true;
    const label = add(row,"span");
    label.textContent = a.displayName || a.email;
    check.setAttribute("aria-label", label.textContent);
    if (a.email && a.email !== label.textContent) add(label,"small").textContent = a.email;
    label.title = [a.displayName,a.email].filter(Boolean).join(" · ");
    const input = add(row,"input");
    input.maxLength = 48;
    input.setAttribute("aria-label",label.title);
    check.onchange = () => {
      input.disabled = !check.checked;
      select.checked = rows.every(r => r.check.checked);
      select.indeterminate = !select.checked && rows.some(r => r.check.checked);
    };
    return {a,check,input};
  });
  select.onchange = () => rows.forEach(r => { r.check.checked = select.checked; r.input.disabled = !select.checked; });
  const error = add(dialog,"p");
  error.setAttribute("role","alert");
  fill.onclick = () => {
    if (!/^[0-9]{1,8}$/.test(start.value)) return start.focus();
    let n = Number(start.value);
    for (const {check,input} of rows) if (check.checked) input.value = String(n++).padStart(start.value.length,"0");
  };
  fill.onclick();
  const footer = add(dialog,"div","","dialog-actions");
  add(footer,"button","取消","ghost-btn").onclick = () => dialog.close();
  const save = add(footer,"button","保存","primary-btn");
  dialog.oncancel = e => { if (save.disabled) e.preventDefault(); };
  save.onclick = async () => {
    const changes = rows.filter(r => r.check.checked && r.a.displayName !== r.input.value.trim());
    const empty = changes.find(r => !r.input.value.trim());
    if (empty) return empty.input.focus();
    dialog.querySelectorAll("input,button").forEach(el => el.disabled = true);
    try {
      const names = Object.fromEntries(changes.map(({a,input}) => [a.id,input.value.trim()]));
      const next = changes.length && await api.renameBatch(gravity ? "gravity" : "codex", names);
      dialog.close();
      showToast(t("已重命名") + " · " + changes.length);
      if (!gravity && next) render(next);
    } catch (e) {
      error.textContent = e.message;
      dialog.querySelectorAll("input,button").forEach(el => el.disabled = false);
      rows.forEach(r => r.input.disabled = !r.check.checked);
    }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

export function wireTransfer(render) {
  let transferMode = "current";
  let transferBusy = false;
  let importSelection = null;

  const dialog = upgrade("Dialog");
  const primary = upgrade("Action");
  const later = upgrade("Later");
  dialog.addEventListener("cancel", e => { if (importing) e.preventDefault(); });
  dialog.addEventListener("close", () => {
    try { localStorage.setItem(welcomeKey, "seen"); } catch { /* Storage unavailable. */ }
  });
  later.onclick = () => dialog.close();
  const startup = upgrade("Startup");
  startup.onclick = async () => {
    startup.disabled = true;
    try {
      const snapshot = await api.updateSettings({ launchAtLogin: true });
      render(snapshot);
      startup.hidden = Boolean(snapshot.settings.launchAtLogin);
    } catch (e) {
      upgrade("Error").textContent = t(e.message);
      upgrade("Error").hidden = false;
    } finally {
      startup.disabled = false;
    }
  };
  primary.onclick = async () => {
    if (importing) return;
    if (complete) {
      dialog.close();
      return;
    }
    importing = true;
    later.disabled = primary.disabled = true;
    primary.textContent = t("导入中");
    upgrade("Error").hidden = true;
    try {
      const result = await api.importCodexAuth();
      if (!result || result.canceled) {
        primary.textContent = t("一键导入");
        return;
      }
      if (result.snapshot) render(result.snapshot);
      const { importedCount, skippedCount, failedCount = 0, needsReauthCount = 0 } = result;
      complete = failedCount === 0;
      upgrade("Status").textContent = t("共 {0} 个账号，新增 {1} 个，保留 {2} 个，失败 {3} 个", importedCount + skippedCount + failedCount, importedCount, skippedCount, failedCount);
      const notes = [];
      if (needsReauthCount) notes.push(t("其中 {0} 个账号需要重新登录。", needsReauthCount));
      if (complete) {
        notes.push(t("请在系统启动项中关闭 CodexAuth，避免两个版本同时运行。"));
        startup.hidden = !result.snapshot?.legacyCodexAuth?.launchAtLogin || result.snapshot?.settings?.launchAtLogin;
        later.hidden = false;
        later.textContent = t("管理启动项");
        later.onclick = async () => {
          try { await api.openAppLink("startup-settings"); }
          catch (e) { showToast(e.message); }
        };
        primary.textContent = t("完成");
      } else {
        const names = result.failures.slice(0, 5).map(f => f.displayName || t("账号 {0}", f.position));
        upgrade("Error").textContent = t("未能读取旧凭证（{0}）。请检查系统授权或使用旧版备份。", names.join("、") + (failedCount > 5 ? "…" : ""));
        upgrade("Error").hidden = false;
        primary.textContent = t("重试导入");
      }
      upgrade("Detail").textContent = notes.join(" ");
    } catch (e) {
      upgrade("Error").textContent = t(e.message);
      upgrade("Error").hidden = false;
      primary.textContent = t("重试导入");
    } finally {
      importing = false;
      later.disabled = primary.disabled = false;
    }
  };
  function reviewImport() {
    later.onclick = () => dialog.close();
    showUpgrade(state.snapshot?.legacyCodexAuth);
  }

  async function startCredentialImport() {
    await withAction(els.importCredentialsBtn, t("选择文件中"), async () => {
      const selection = await api.selectPortable();
      if (selection.canceled) return;
      importSelection = selection;
      openCredentialTransfer("import");
    });
  }

  document.getElementById("exportOne").onclick = () => {
    const account = state.snapshot?.accounts.find(a => a.id === state.menuAccountId);
    closeMenu(els.accountMenu);
    if (account) openCredentialTransfer("codex-one:" + account.id, account);
  };
  window.addEventListener("gravity-export-one", event => {
    const account = event.detail;
    if (account?.id) openCredentialTransfer("gravity-one:" + account.id, account);
  });
  document.getElementById("batchRename").onclick = async () => {
    closeMenu(document.getElementById("transferMenu"));
    const gravity = ["gravity","gravityUsage"].includes(state.activePage);
    try {
      const data = gravity ? await api.gravityAuthState(false,false) : state.snapshot;
      if (!data?.accounts?.length) return showToast(t("暂无账号"));
      openNames(data.accounts, gravity, render);
    } catch (error) { showToast(error.message); }
  };

  function openCredentialTransfer(mode, account) {
    transferMode = mode;
    const exporting = mode !== "import";
    const all = exporting && mode !== "current" && !account;
    els.transferForm.reset();
    els.transferError.textContent = "";
    els.transferTitle.textContent = mode === "gravity" ? t("全部 Antigravity 账号")
      : mode === "codex" ? t("全部 Codex 账号")
      : all ? t("两个平台全部导出") : exporting ? t("当前 Codex 登录") : t("导入账号凭证");
    els.transferDescription.textContent = mode === "all"
      ? t("包含当前 Codex 登录及两个平台的已保存账号。未保存的 Antigravity 登录请先保存。")
      : mode === "gravity" ? t("仅导出已保存的 Antigravity 账号。导入时保留本机已有账号。")
      : all ? t("每个账号导出一份文件，使用相同的密码设置。")
      : exporting
      ? t("导出当前登录。设置密码后，导入时需要相同密码。")
      : t("已选择 {0} 个文件。无密码凭证或 auth.json 可直接导入。有密码的文件请按原密码分批导入。", importSelection.count);
    if (account) {
      els.transferTitle.textContent = t("导出此账号");
      els.transferDescription.textContent = [account.displayName,account.email].filter(Boolean).join(" · ");
    }
    els.transferDescription.title = exporting ? "" : importSelection.names.join("\n");
    function syncPassword() {
      const protectedExport = exporting && els.transferPassword.value.length > 0;
      els.transferConfirmGroup.hidden = !protectedExport;
      if (!protectedExport) els.transferConfirm.value = "";
      document.getElementById("transferWarning").hidden = !exporting || protectedExport;
      els.transferSubmit.textContent = !exporting ? t("导入所选账号") : !protectedExport
        ? t("无密码导出") : all ? t("选择保存文件夹") : t("选择保存位置");
    }
    els.transferPassword.oninput = syncPassword;
    syncPassword();
    els.transferDialog.showModal();
    els.transferPassword.focus();
  }

  async function submitCredentialTransfer(event) {
    event.preventDefault();
    if (transferBusy || !els.transferForm.reportValidity()) return;
    const exporting = transferMode !== "import";
    if (exporting && els.transferPassword.value !== els.transferConfirm.value) {
      els.transferError.textContent = t("两次输入的迁移密码不一致。");
      return;
    }
    transferBusy = true;
    els.transferError.textContent = "";
    els.transferSubmit.disabled = true;
    els.transferCancel.disabled = true;
    let password = els.transferPassword.value;
    els.transferPassword.disabled = els.transferConfirm.disabled = true;
    try {
      const result = exporting ? await api.exportPortable(password, transferMode) : await api.importPortable(password, importSelection.selectionId);
      if (!result.canceled) {
        if (!exporting && result.codexCount > 0) chooseGroup("all");
        if (result.snapshot) render(result.snapshot);
        els.transferDialog.close();
        if (!exporting && result.importedCount === 0 && result.skippedCount) {
          showToast(t("账号已存在，已保留本机凭证。"));
          return;
        }
        showToast(exporting && !password ? t("已无密码导出，请妥善保管文件。") : transferMode === "all" ? t("已导出 Codex {0} 个，Antigravity {1} 个", result.codexCount, result.gravityCount)
          : exporting && !transferMode.includes(":") && transferMode !== "current" ? t("已导出 {0} 个账号的加密凭证", result.count)
          : exporting ? t("加密凭证已导出，可在另一台电脑导入")
          : t("已导入 {0} 个账号{1}，在列表点击“切换”即可使用", result.importedCount, result.skippedCount ? t("，{0} 个账号保留本机凭证", result.skippedCount) : ""));
      }
    } catch (error) { els.transferError.textContent = t(error.message); }
    finally {
      password = "";
      els.transferPassword.disabled = els.transferConfirm.disabled = false;
      if (!exporting) els.transferPassword.value = "";
      transferBusy = false;
      els.transferSubmit.disabled = false;
      els.transferCancel.disabled = false;
    }
  }

  els.exportCredentialsBtn.addEventListener("click", () => {
    closeMenu(els.transferMenu);
    els.exportScopeDialog.returnValue = "";
    els.exportScopeDialog.showModal();
  });
  els.exportScopeDialog.addEventListener("close", () => {
    const scope = els.exportScopeDialog.returnValue;
    if (["current", "all", "gravity", "codex"].includes(scope)) openCredentialTransfer(scope);
  });
  els.importCodexAuthBtn?.addEventListener("click", () => {
    closeMenu(els.transferMenu);
    reviewImport();
  });
  els.importCodexAuthBannerBtn?.addEventListener("click", reviewImport);
  els.importCredentialsBtn.addEventListener("click", () => { closeMenu(els.transferMenu); startCredentialImport(); });
  els.transferForm.addEventListener("submit", submitCredentialTransfer);
  els.transferCancel.addEventListener("click", () => els.transferDialog.close());
  els.transferDialog.addEventListener("cancel", (event) => { if (transferBusy) event.preventDefault(); });
  els.transferDialog.addEventListener("close", () => {
    els.transferPassword.oninput = null;
    els.transferForm.reset(); els.transferError.textContent = "";
    if (importSelection) { api.cancelPortable(importSelection.selectionId).catch(() => {}); importSelection = null; }
  });
}
