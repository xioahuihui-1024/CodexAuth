import { t } from "../shared/ui.mjs";
import { radarVisible } from "./radar.mjs";
import { ledgerVisible } from "./ledger.mjs";
import { createPoll, createRefreshQueue } from "../shared/refresh.mjs";
import { api } from "../shared/ui.mjs";
import { els, state } from "./context.mjs";
import { showToast } from "./feedback.mjs";
import { isRefreshing, renderAllAccountsQuota } from "./overview.mjs";

const readDashboard = createRefreshQueue(() => {
  if (!isRefreshing()) return renderAllAccountsQuota();
});

export function loadDashboard(queue = true) {
  return readDashboard({ queue });
}

const poll = createPoll(8000,
  () => loadDashboard(false).catch(error => showToast(error.message)));

export function syncDashboardPoll() {
  // macOS already receives the main process minute tick via state:changed.
  poll(api.platform !== "darwin" && !document.hidden && state.activePage === "usage");
}

export function wireDashboard(refreshGravity) {
  const providerTabs = document.querySelector(".provider-tabs");
  const pageTabs = document.querySelector(".page-tabs");
  const codex = document.getElementById("codexTab");
  const gravity = document.getElementById("gravityTab");
  const ledger = document.getElementById("ledgerTab");
  const radar = document.getElementById("radarTab");
  const browser = document.getElementById("browserBtn");
  browser.onclick = async () => {
    browser.disabled = true;
    try { await api.openWorkspace(); }
    catch (error) { showToast(error.message); }
    finally { browser.disabled = false; }
  };
  let useGravity = false;
  let usage = false;
  function labelTabs() {
    browser.hidden = useGravity || api.platform !== "win32" || !api.openWorkspace;
    const key = useGravity ? "额度" : "总览";
    els.usageTab.dataset.i18n = key;
    els.usageTab.textContent = t(key);
  }
  labelTabs();
  document.addEventListener("languagechange", labelTabs);

  function select(nextGravity, nextUsage, requestStale = false, tokens = false, showRadar = false) {
    const providerChanged = nextGravity !== useGravity;
    const usageChanged = (state.activePage === "radar") !== showRadar || nextUsage !== usage || (state.activePage === "ledger") !== tokens;
    const enter = providerChanged ? "provider" : usageChanged ? "tab" : "";
    useGravity = nextGravity;
    usage = nextUsage;
    radar.hidden = ledger.hidden = useGravity;
    labelTabs();
    state.activePage = showRadar ? "radar" : tokens ? "ledger" : useGravity ? (usage ? "gravityUsage" : "gravity") : (usage ? "usage" : "accounts");
    if (providerTabs) providerTabs.dataset.provider = useGravity ? "gravity" : "codex";
    if (pageTabs) pageTabs.dataset.tab = showRadar ? "radar" : tokens ? "ledger" : usage ? "usage" : "accounts";
    codex.setAttribute("aria-pressed", String(!useGravity));
    gravity.setAttribute("aria-pressed", String(useGravity));
    for (const [tab, active] of [[els.accountsTab, !usage && !tokens && !showRadar], [els.usageTab, usage], [ledger, tokens], [radar, showRadar]]) {
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    }
    for (const page of document.querySelectorAll(".shell > .page")) {
      const active = page.id === state.activePage + "Page";
      if (active && enter) page.dataset.enter = enter;
      else if (!active) delete page.dataset.enter;
      page.classList.toggle("active", active);
    }
    ledgerVisible(tokens);
    radarVisible(showRadar);
    syncDashboardPoll();
    if (useGravity) {
      refreshGravity();
    } else if (usage) {
      loadDashboard().catch(error => showToast(error.message));
      if (requestStale && state.snapshot?.settings?.autoRefreshQuota === true) {
        api.refreshStaleQuotas?.().catch(() => {});
      }
    }
  }

  function chooseProvider(next) {
    if (next === useGravity) return;
    select(next, usage);
    api.selectProvider?.(next ? "gravity" : "codex").catch(error => showToast(error.message));
  }
  codex.onclick = () => chooseProvider(false);
  gravity.onclick = () => chooseProvider(true);
  els.accountsTab.onclick = () => select(useGravity, false);
  radar.onclick = () => select(false, false, false, false, true);
  ledger.onclick = () => select(false, false, false, true);
  els.usageTab.onclick = () => select(useGravity, true, true);
  // Native restore and the other window's selection must not echo a write.
  return provider => {
    if (useGravity !== (provider === "gravity")) select(provider === "gravity", usage);
  };
}
