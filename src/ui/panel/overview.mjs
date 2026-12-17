import { renderTimeline, wireTimeline } from "./timeline.mjs";
import { capacity } from "./capacity.mjs";
import { showPlan, countdown, forecast } from "./quota-display.mjs";
import { readAccountSnapshot } from "../shared/refresh.mjs";
import { createMeter, renderQuotaWindows } from "../shared/meters.mjs";
import { api, createAccountList, node, q, setText, t } from "../shared/ui.mjs";
import { createBatchRefresh } from "./batch.mjs";
import { OVERVIEW_PRIVACY_KEY, els, state } from "./context.mjs";
import { flashRefreshState, formatDate } from "./feedback.mjs";

function usageScopeLabel(since, quota) {
  const checked = Date.parse(quota?.checkedAt);
  if (quota?.source === "account-cache" || (quota?.source !== "online-account" && checked < Date.parse(since))) return t("当前账号缓存");
  if (since) return t("当前账号自 {0} 后", formatDate(since));
  return t("全部本地日志");
}

const pace = node("span", "quota-forecast");
document.querySelector("#usagePage .section-head").append(pace);

function renderCurrent(account) {
  setText(pace, account ? forecast(account, Date.now(), pace) : "");
  const quota = account?.quotaSnapshot;
  const failure = account && overviewQuotaFailure(account);
  renderQuotaWindows(els, quota);
  showPlan(els.planType, account);
  for (const kind of ["session", "weekly"]) {
    const meter = els[kind + "Meter"].parentElement;
    decorate(meter.parentElement, els[kind + "Percent"], els[kind + "Reset"], quota?.[kind], kind, true);
  }
  const sourceText = q.quotaFreshnessLabel(quota);
  els.quotaSource.textContent = (failure || quota?.error) ? t("{0} · 更新失败", sourceText) : sourceText;
  els.quotaSource.title = [usageScopeLabel(account?.lastSwitchedAt, quota), q.quotaEstimateStatusLabel(quota).replace(/^ · /, ""), failure || quota?.error].filter(Boolean).join("\n");
  els.creditsInfo.textContent =
    quota?.credits?.balance !== undefined && quota?.credits?.balance !== null
      ? t("余额 {0}", quota.credits.balance)
      : t("余额 --");
  els.resetCreditsInfo.textContent = q.resetCreditsLabel(quota?.resetCredits, { compact: true });
  els.resetCreditsInfo.title = q.resetCreditsLabel(quota?.resetCredits);
}

function renderOverviewPrivacy() {
  const label = state.overviewEmailsHidden ? t("显示邮箱") : t("隐藏邮箱");
  els.overviewPrivacyBtn.title = label;
  els.overviewPrivacyBtn.setAttribute("aria-label", label);
  els.overviewPrivacyBtn.setAttribute("aria-pressed", String(state.overviewEmailsHidden));
  state.overviewNames.forEach(({ element, label }, index) => {
    setText(element, state.overviewEmailsHidden ? t("账号 {0}", index + 1) : label);
  });
}

export function toggleOverviewPrivacy() {
  state.overviewEmailsHidden = !state.overviewEmailsHidden;
  try { window.localStorage?.setItem(OVERVIEW_PRIVACY_KEY, String(state.overviewEmailsHidden)); }
  catch { /* Keep the toggle usable if local preferences cannot be saved. */ }
  renderOverviewPrivacy();
  applyFilters();
}

export const { refreshAllAccountsQuota, overviewQuotaFailure, isRefreshing } = createBatchRefresh({
  api, els, t, flashRefreshState, renderAllAccountsQuota, q,
  paintOverview: accounts => {
    state.allAccountsRequestId++;
    paintOverview(accounts);
  },
  updateFailure: id => updateGrid.patch(id, {}),
});

function decorate(root, value, foot, data, kind, hero = false) {
  const now = Date.now();
  const left = q.displayRemainingPercent(data);
  const expired = data?.resetsAt > 0 && data.resetsAt * 1000 <= now;
  root.dataset.level = expired || left == null ? "unknown" : left <= 5 ? "low" : left <= 20 ? "warn" : kind;
  if (expired) setText(value, "—");
  const date = new Date(data?.resetsAt * 1000);
  const absolute = Number.isFinite(date.getTime()) ? q.formatDateTime(date, date.toDateString() === new Date(now).toDateString() ? "clock" : "stamp") : "";
  foot.title = q.formatUsedFootnote(data);
  if (data?.resetsAt > 0) {
    const text = countdown(data, now);
    setText(foot, hero && !expired && absolute ? text + " · " + absolute : text);
  }
}

const filters = node("div", "quota-filters");
const sort = node("select");
const groups = ["all", "ok", "low", "check"];
let selected = "all";
let frame;
function scheduleSummary() {
  frame ??= requestAnimationFrame(() => {
    frame = null;
    applyFilters();
  });
}

function applyFilters() {
  renderTimeline(lastAccounts, overviewQuotaFailure);
  const counts = { all: 0, ok: 0, low: 0, check: 0 };
  const now = Date.now() / 1000;
  for (const card of els.allAccountsGrid.children) {
    if (!card.dataset.group) continue;
    counts.all++;
    counts[card.dataset.group]++;
    card.hidden = selected !== "all" && card.dataset.group !== selected;
    const reset = Number(card.dataset[sort.value]);
    card.style.order = sort.value ? String(reset > now ? Math.ceil(reset - now) : 2147483647) : "";
  }
  const labels = [t("全部"), t("充足"), t("余量低"), t("待核实")];
  groups.forEach((key, i) => {
    const btn = filters.children[i];
    setText(btn, labels[i] + " " + counts[key]);
    btn.setAttribute("aria-pressed", String(key === selected));
    btn.disabled = !counts[key];
  });
  if (selected !== "all" && !counts[selected]) {
    selected = "all";
    applyFilters();
  }
  filters.children[1].title = t("两个周期剩余均超过 20%，含缓存");
  filters.children[2].title = t("任一周期剩余不超过 20%，含已用尽");
  filters.children[3].title = t("缺少数据、重置待更新或登录异常");
  sort.setAttribute("aria-label", t("额度排序"));
  [t("默认顺序"), t("短周期先重置"), t("周额度先重置")].forEach((label, i) => setText(sort.options[i], label));
}

function createOverviewCard() {
  const element = node("article", "all-account-card");
  const head = node("div", "all-account-head");
  const name = node("strong");
  const badge = node("span", "plan-badge");
  head.append(name, badge);
  const note = node("p", "all-account-status");
  const session = createMeter("session", { overview: true });
  const weekly = createMeter("weekly", { overview: true });
  const footer = node("div", "all-account-footer");
  const resets = node("span", "all-account-resets");
  const subscription = node("span", "all-account-subscription");
  footer.append(resets, subscription);
  element.append(head, note, session.element, weekly.element, footer);

  function update(account, index) {
    if (account.isActive) renderCurrent(account);
    element.classList.toggle("active", Boolean(account.isActive));
    state.overviewNames[index] = { element: name, label: account.displayName };
    showPlan(badge, account);
    const failure = overviewQuotaFailure(account);
    const quota = account.quotaSnapshot;
    setText(note, [
      account.isActive ? t("当前账号") : "",
      account.needsReauth ? t("需要重新登录") : failure || quota?.error || account.onlineQuotaStatus?.error ? t("更新失败") : "",
      q.quotaFreshnessLabel(failure && quota ? { ...quota, source: "account-cache" } : quota),
    ].filter(Boolean).join(" · "));

    session.update(quota?.session);
    weekly.update(quota?.weekly);
    for (const [kind, row] of [["session", session.element], ["weekly", weekly.element]]) {
      decorate(row, row.querySelector("strong"), row.lastElementChild, quota?.[kind], kind);
    }
    const windows = [quota?.session, quota?.weekly];
    const info = capacity(account, failure);
    const known = !info.reason || info.empty;
    if (info.reason) setText(note, [info.reason, note.textContent].join(" · "));
    note.title = failure ? t(failure) : note.textContent;
    element.dataset.group = failure || account.needsReauth || account.onlineQuotaStatus?.error || quota?.error || !known
      ? "check" : windows.some(w => q.displayRemainingPercent(w) <= 20) ? "low" : "ok";
    for (const kind of ["session", "weekly"]) element.dataset[kind] = quota?.[kind]?.resetsAt || 0;
    scheduleSummary();
    setText(resets, q.resetCreditsLabel(quota?.resetCredits, { compact: true }));
    resets.title = q.resetCreditsLabel(quota?.resetCredits);
    const expiry = q.subscriptionDisplay(account.subscription);
    setText(subscription, expiry.label);
    subscription.title = expiry.title;
  }
  return { element, update };
}

const updateGrid = createAccountList(els.allAccountsGrid, createOverviewCard);
let lastAccounts = [];

export function paintOverview(accounts = lastAccounts) {
  lastAccounts = accounts;
  els.allAccountsGrid.querySelector(".all-account-no-data")?.remove();
  state.overviewNames = [];
  if (!accounts.some(account => account.isActive)) renderCurrent(null);
  updateGrid(accounts);
  scheduleSummary();
  renderOverviewPrivacy();
}

export function patchOverview({ id, patch }) {
  updateGrid.patch(id, patch);
}

export async function renderAllAccountsQuota() {
  const requestId = ++state.allAccountsRequestId;
  try {
    const data = await readAccountSnapshot(api.getAllAccountsQuota);
    if (requestId !== state.allAccountsRequestId || !Array.isArray(data?.accounts)) return;
    paintOverview(data.accounts);
  } catch (error) {
    if (requestId !== state.allAccountsRequestId) return;
    if (lastAccounts.length) return;
    paintOverview([]);
    const empty = node("p", "all-account-no-data");
    empty.textContent = t("全部账号额度暂时不可用");
    els.allAccountsGrid.append(empty);
    if (error instanceof Error) console.warn(error.message);
  }
}

export function wireOverview() {
  for (const key of groups) {
    const btn = node("button");
    btn.type = "button";
    btn.addEventListener("click", () => { selected = key; applyFilters(); });
    filters.append(btn);
  }
  for (const key of ["", "session", "weekly"]) sort.add(new Option("", key));
  sort.addEventListener("change", applyFilters);
  filters.append(sort);
  wireTimeline(filters, applyFilters);
  els.allAccountsGrid.before(filters);
  applyFilters();
  els.overviewPrivacyBtn.addEventListener("click", toggleOverviewPrivacy);
  els.overviewRefreshBtn.addEventListener("click", refreshAllAccountsQuota);
  renderOverviewPrivacy();
}
