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
  bar.hidden = !entries.size;
  setText(advice, !active || active === "check" ? t("请先核实当前额度") :
    active === "ready" ? t("当前可开工") : ready ? t("建议先换号再开工") : t("建议暂缓开工"));
  setText(count, t("{0}/{1} 个符合建议", ready, entries.size));
  setText(threshold, buttons[level].title);
}
setInterval(() => { if (!document.hidden && list.getClientRects().length) refreshPlan(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPlan(); });
