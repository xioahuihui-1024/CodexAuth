import { node, q, setText, t } from "../shared/ui.mjs";

// Conservative planning hints only. Never dispatch a task or restart Codex.
const budgets = [[5, 3], [15, 5], [30, 10]];
let level = 1;
const list = document.querySelector("#accountList");
const bar = node("div", "quota-plan");
const controls = node("div", "plan-levels");
const advice = node("strong");
const count = node("span");
const buttons = budgets.map((_, index) => {
  const button = node("button");
  button.type = "button";
  button.onclick = () => { level = index; refreshPlan(); };
  controls.append(button);
  return button;
});
const threshold = node("span", "plan-threshold");
bar.append(controls, advice, threshold, count);
const row = node("div", "plan-row");
list.before(row);
row.append(document.querySelector("#switchEffect"), bar);
const entries = new Map();
const toolbar = document.querySelector("#accountsPage .account-toolbar");
const search = node("input", "account-filter");
search.type = "search";
const sort = node("button", "queue-order");
sort.type = "button";
let ranked = true;
toolbar.querySelector(".toolbar-actions").before(search, sort);
const summary = node("div", "pace-summary");
const next = node("strong");
const pace = node("span");
summary.append(next, pace);
document.querySelector("#autoRecoverySummary").before(summary);
search.oninput = () => { filterAccounts(); list.scrollTop = 0; };
sort.onclick = () => { ranked = !ranked; refreshPlan(); list.scrollTop = 0; };
const emptySearch = node("div", "queue-empty");
emptySearch.hidden = true;
list.after(emptySearch);

function filterAccounts() {
  const needle = search.value.trim().toLowerCase();
  let found = 0;
  for (const { card, account } of entries.values()) {
    const match = !needle || [account.displayName, account.email, account.planType].join(" ").toLowerCase().includes(needle);
    card.hidden = !match;
    if (match) found++;
  }
  emptySearch.hidden = !needle || !entries.size || found > 0;
  setText(emptySearch, t("无匹配账号"));
}

// Read saved percentage deltas, never infer plan capacity from token counts.
function forecast(account, now) {
  let first;
  const details = [];
  if (account && !account.needsReauth && !account.onlineQuotaStatus?.error) {
    for (const kind of ["session", "weekly"]) {
      const data = account.quotaSnapshot?.[kind];
      const remaining = q.remainingPercent(data);
      const trend = account.quotaPace?.[kind];
      if (remaining === null || !(data.resetsAt * 1000 > now)) continue;
      const title = q.quotaWindowLabel(kind, data);
      if (remaining === 0) return t("{0}已用尽", title);
      if (!(trend?.rate > 0) || now - trend.at > 900000) continue;
      const end = Date.parse(account.quotaSnapshot.checkedAt) + remaining / trend.rate * 3600000;
      details.push(t("{0} · 近 {1} 分钟平均每小时消耗 {2} 个百分点", title, trend.minutes, trend.rate.toFixed(1)));
      if (end < data.resetsAt * 1000 && (!first || end < first.end)) first = { title, end };
    }
  }
  pace.title = details.join("\n") || t("至少采集 3 次，跨度 10 分钟且消耗达到 2 个百分点后估算");
  if (!first) return details.length ? t("已测窗口预计先重置") : t("消耗速度采集中");
  if (first.end <= now) return t("预计已耗尽，请刷新");
  const date = new Date(first.end);
  return t("{0}约 {1} 用尽", first.title, q.formatDateTime(date, date.toDateString() === new Date(now).toDateString() ? "clock" : "stamp"));
}

function updateQueue(now) {
  const all = [...entries.values()];
  const current = all.find(e => e.account.isActive);
  const candidates = all.filter(e => !e.account.isActive && Array.isArray(e.account.switchKey));
  // If a deadline crossed while the view was open, treat it as unverified.
  function key({ account }) {
    const k = account.switchKey;
    return k[0] * 1000 > now && ![account.quotaSnapshot, ...(account.quotaSnapshot?.additional ?? [])]
      .some(g => [g?.session, g?.weekly].some(w => w && w.resetsAt * 1000 <= now))
      ? k : [Number.MAX_SAFE_INTEGER, 10001, k[2], k[3]];
  }
  const keys = new Map(candidates.map(e => [e, key(e)]));
  candidates.sort((a,b) => {
    const x = keys.get(a), y = keys.get(b);
    return x[0]-y[0] || x[1]-y[1] || x[2]-y[2] || x[3]-y[3] || (a.account.id < b.account.id ? -1 : 1);
  });
  const ranks = new Map(candidates.map((e,i) => [e, i+1]));
  const rule = t("候选复核顺序：5 小时先重置 → 同时剩余多 → 套餐优先级 → 最低余量高。切换前联网确认，任务档位仅作建议。");
  for (const entry of all) {
    const n = ranks.get(entry);
    const { card, rank, account } = entry;
    const tentative = keys.get(entry)?.[0] === Number.MAX_SAFE_INTEGER;
    setText(rank, n ? "#" + n : "");
    rank.hidden = !n;
    rank.title = tentative ? t("无有效 5 小时窗口，按套餐和余量复核") : rule;
    card.style.order = ranked ? String(account.isActive ? 0 : n ?? all.length + 1) : "";
  }
  const best = candidates[0];
  summary.hidden = !all.length;
  setText(next, best ? t("优先复核 · {0}", best.account.displayName) : t("暂无候选账号"));
  next.title = next.textContent + "\n" + rule;
  pace.title = "";
  setText(pace, current ? forecast(current.account, now) : t("未检测到登录"));
  setText(sort, ranked ? t("5 小时先重置 ↓") : t("保存顺序"));
  sort.title = rule;
  sort.setAttribute("aria-pressed", String(ranked));
  search.placeholder = t("搜索账号");
  search.setAttribute("aria-label", search.placeholder);
  list.classList.toggle("dense-list", all.length >= 5);
  filterAccounts();
}

function countdown(data, now) {
  const end = Number(data?.resetsAt) * 1000;
  if (!Number.isFinite(end) || end <= 0) return t("重置时间未知");
  if (end <= now) return t("待更新");
  const minutes = Math.ceil((end - now) / 60000);
  const hours = Math.floor(minutes / 60);
  if (minutes % 1440 === 0) return t("{0}天后重置", hours / 24);
  if (minutes % 60 === 0 && hours < 24) return t("{0}小时后重置", hours);
  if (hours >= 24) return t("{0}天 {1}小时后重置", Math.floor(hours / 24), hours % 24);
  return hours ? t("{0}小时 {1}分后重置", hours, minutes % 60) : t("{0}分钟后重置", minutes);
}

function drawWindow(metric, kind, data, now) {
  const left = q.displayRemainingPercent(data);
  const expired = data?.resetsAt > 0 && data.resetsAt * 1000 <= now;
  const uncertain = expired || left === null;
  const label = q.windowTitle(kind, data);
  setText(metric.label, label);
  setText(metric.value, expired ? "—" : q.formatRemainingText(data));
  setText(metric.time, countdown(data, now));
  metric.root.title = q.formatUsedFootnote(data);
  metric.root.dataset.tone = uncertain ? "unknown" : left <= 5 ? "low" : left <= 20 ? "warn" : kind;
  metric.track.classList.toggle("forecast", q.isEstimatedWindow(data));
  metric.fill.style.width = (uncertain ? 0 : left) + "%";
}

export function createGauge(id, card, line) {
  const element = node("div", "quota-pair account-quota-preview");
  const rank = node("span", "queue-rank");
  line.prepend(rank);
  const badge = node("small", "plan-badge");
  const gauges = ["session", "weekly"].map(kind => {
    const root = node("div", "quota-gauge");
    const label = node("span");
    const value = node("strong");
    const track = node("div", "quota-track");
    const fill = node("div");
    const time = node("small");
    track.append(fill);
    root.append(label, value, track, time);
    element.append(root);
    return { root, label, value, time, track, fill, kind };
  });
  return { element, update(account) {
    card.classList.toggle("selected-account", Boolean(account.isActive));
    line.append(badge);
    entries.set(id, { account, card, gauges, badge, rank });
  } };
}

function assess(account, now) {
  const snapshot = account.quotaSnapshot;
  if (account.needsReauth || snapshot?.allowed === false || snapshot?.limitReached) return "blocked";
  if (!snapshot || account.onlineQuotaStatus?.error) return "check";
  let unknown = !(Math.abs(now - Date.parse(snapshot.checkedAt)) < 15 * 60000);
  let low = false;
  for (const group of [snapshot, ...(snapshot.additional ?? [])]) {
    if (group.allowed === false || group.limitReached) return "blocked";
    if (group.unknownWindow || (!group.session && !group.weekly)) unknown = true;
    for (const [i, data] of [group.session, group.weekly].entries()) {
      if (!data) continue;
      const left = q.displayRemainingPercent(data);
      if (left === null || !(data.resetsAt * 1000 > now)) unknown = true;
      else if (left <= 2) return "blocked";
      else if (left < budgets[level][i]) low = true;
    }
  }
  return unknown ? "check" : low ? "low" : "ready";
}

let pending = 0;
export function schedulePlan() {
  if (!pending) pending = requestAnimationFrame(refreshPlan);
}
export function refreshPlan() {
  if (pending) cancelAnimationFrame(pending);
  pending = 0;
  const now = Date.now();
  const names = [t("轻任务"), t("中任务"), t("重任务")];
  buttons.forEach((button, i) => {
    setText(button, names[i]);
    button.setAttribute("aria-pressed", String(i === level));
    button.title = t("建议短周期 ≥ {0}% · 周 ≥ {1}%", ...budgets[i]);
  });
  let active, ready = 0;
  for (const [id, entry] of entries) {
    const { account, card, gauges, badge } = entry;
    if (!list.contains(card)) { entries.delete(id); continue; }
    gauges.forEach(g => drawWindow(g, g.kind, account.quotaSnapshot?.[g.kind], now));
    const status = assess(account, now);
    if (status === "ready") ready++;
    if (account.isActive) active = status;
    badge.dataset.status = status;
    setText(badge, { ready: t("余量充足"), low: t("余量偏低"), check: t("待核实"), blocked: t("暂不可用") }[status]);
    badge.title = status === "check" ? t("数据缺失、刷新失败或超过 15 分钟，请先核实") : buttons[level].title;
  }
  updateQueue(now);
  bar.hidden = !entries.size;
  setText(advice, !active || active === "check" ? t("请先核实当前额度") :
    active === "ready" ? t("当前可开工") : ready ? t("建议先换号再开工") : t("建议暂缓开工"));
  setText(count, t("{0}/{1} 个符合建议", ready, entries.size));
  setText(threshold, buttons[level].title);
}
setInterval(() => { if (!document.hidden && list.getClientRects().length) refreshPlan(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPlan(); });
