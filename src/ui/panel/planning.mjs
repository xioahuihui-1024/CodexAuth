import { accountGroup } from "./capacity.mjs";
import { countdown, forecast } from "./quota-display.mjs";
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
toolbar.querySelector(".toolbar-actions").before(search);
const summary = node("div", "pace-summary");
const next = node("strong");
const pace = node("span");
summary.append(next, pace);
document.querySelector("#autoRecoverySummary").before(summary);
search.oninput = () => { filterAccounts(); list.scrollTop = 0; };
const emptySearch = node("div", "queue-empty");
emptySearch.hidden = true;
list.after(emptySearch);

const groupBar = node("div", "account-groups");
const groupNames = ["all", "ready", "cool", "check", "disabled"];
let group = "all";
export function chooseGroup(key) {
  group = key;
  search.value = "";
  filterAccounts();
  list.scrollTop = 0;
}
for (const key of groupNames) {
  const btn = node("button");
  btn.type = "button";
  btn.dataset.group = key;
  btn.onclick = () => { group = key; filterAccounts(); list.scrollTop = 0; };
  groupBar.append(btn);
}
row.after(groupBar);

function filterAccounts() {
  const needle = search.value.trim().toLowerCase();
  let found = 0;
  const now = Date.now();
  const counts = {all: entries.size, ready:0, cool:0, check:0, disabled:0};
  for (const { card, account } of entries.values()) {
    const status = account.disabled ? "disabled" : accountGroup(account, null, now);
    counts[status]++;
    const match = (group === "all" || group === status) &&
      (!needle || [account.displayName, account.email, account.planType].join(" ").toLowerCase().includes(needle));
    card.hidden = !match;
    if (match) found++;
  }
  const labels = document.documentElement.lang === "en" ? ["All","Available","Cooling","Check","Disabled"] : ["全部","可用","冷却","待核实","已禁用"];
  groupBar.hidden = !entries.size;
  groupNames.forEach((key,i) => {
    const button = groupBar.children[i];
    setText(button, labels[i] + " " + counts[key]);
    button.setAttribute("aria-pressed",String(group === key));
  });
  emptySearch.hidden = !entries.size || found > 0;
  setText(emptySearch, t("无匹配账号"));
}

function updateQueue(now) {
  const all = [...entries.values()];
  const current = all.find(e => e.account.isActive);
  const candidates = all.filter(e => !e.account.disabled && !e.account.isActive && !weeklyBlocked(e.account, now) && Array.isArray(e.account.switchKey));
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
  for (const {card, account} of all) {
    card.style.order = account.isActive ? "-1" : account.disabled ? "1" : "";
    card.classList.toggle("is-disabled", Boolean(account.disabled));
  }
  const best = candidates[0];
  summary.hidden = !all.length;
  setText(next, best ? t("优先复核 · {0}", best.account.displayName) : t("暂无候选账号"));
  next.title = next.textContent;
  pace.title = "";
  setText(pace, current ? forecast(current.account, now, pace) : t("未检测到登录"));
  search.placeholder = t("搜索账号");
  search.setAttribute("aria-label", search.placeholder);
  list.classList.toggle("dense-list", all.length >= 5);
  filterAccounts();
}

function weeklyBlocked(account, now) {
  const week = account.quotaSnapshot?.weekly;
  return week?.windowMinutes === 10080 && week.resetsAt * 1000 > now &&
    q.displayRemainingPercent(week) === 0;
}

function drawWindow(metric, kind, data, now, weeklyLock) {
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
  const minutes = Number(data?.windowMinutes);
  const cooling = left === 0 && data?.resetsAt * 1000 > now && minutes > 0;
  metric.root.classList.toggle("cooling", cooling);
  const waiting = cooling ? Math.min(100, (data.resetsAt * 1000 - now) / (minutes * 60000) * 100) : 0;
  metric.fill.style.width = (cooling ? waiting : uncertain ? 0 : left) + "%";
  const paused = weeklyLock && kind === "session" && !uncertain && left > 0;
  metric.root.classList.toggle("paused", paused);
  if (paused) {
    const en = document.documentElement.lang === "en";
    metric.root.title += " · " + countdown(data, now);
    setText(metric.time, en ? "Weekly limit reached" : "周额度用尽 · 暂不可用");
  }
  if (kind === "session") metric.root.title += " · " + metric.time.textContent;
  if (cooling) {
    const en = document.documentElement.lang === "en";
    setText(metric.time, (en ? "Cooling · " : "冷却 · ") + countdown(data, now));
    metric.root.title += en ? " · Stripes show time left until reset" : " · 斜纹表示距离重置还要等待的时间";
  }
}

export function createGauge(id, card, line) {
  const element = node("div", "quota-pair account-quota-preview");
  const badge = node("small", "plan-badge");
  const gauges = ["session", "weekly"].map(kind => {
    const root = node("div", "quota-gauge");
    root.dataset.window = kind;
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
    entries.set(id, { account, card, gauges, badge });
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
  let active, ready = 0, enabled = 0;
  for (const [id, entry] of entries) {
    const { account, card, gauges, badge } = entry;
    if (!list.contains(card)) { entries.delete(id); continue; }
    const weeklyLock = weeklyBlocked(account, now);
    gauges.forEach(g => drawWindow(g, g.kind, account.quotaSnapshot?.[g.kind], now, weeklyLock));
    card.dataset.availability = account.disabled ? "disabled" : account.needsReauth ? "reauth" : assess(account,now);
    if (account.disabled) {
      badge.dataset.status = "disabled";
      setText(badge, t("已禁用"));
      badge.title = "";
      continue;
    }
    enabled++;
    const status = assess(account, now);
    if (status === "ready") ready++;
    if (account.isActive) active = status;
    badge.dataset.status = status;
    setText(badge, { ready: t("余量充足"), low: t("余量偏低"), check: t("待核实"), blocked: t("暂不可用") }[status]);
    if(status==="blocked"){
      const en=document.documentElement.lang==="en";
      const exhausted=["weekly","session"].find(k=>{
        const w=account.quotaSnapshot?.[k];
        return w && w.resetsAt*1000>now && q.displayRemainingPercent(w)===0;
      });
      if(account.needsReauth)setText(badge,t("需要重新登录"));
      else if(exhausted)setText(badge,exhausted==="weekly"?(en?"Weekly exhausted":"周额度用尽"):(en?"5h exhausted":"5 小时用尽"));
    }
    badge.title = status === "check" ? t("数据缺失、刷新失败或超过 15 分钟，请先核实") : buttons[level].title;
  }
  updateQueue(now);
  bar.hidden = !entries.size;
  setText(advice, !active || active === "check" ? t("请先核实当前额度") :
    active === "ready" ? t("当前可开工") : ready ? t("建议先换号再开工") : t("建议暂缓开工"));
  setText(count, t("{0}/{1} 个符合建议", ready, enabled));
  setText(threshold, buttons[level].title);
}
setInterval(() => { if (!document.hidden && list.getClientRects().length) refreshPlan(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPlan(); });
