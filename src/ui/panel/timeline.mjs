import { node, q, setText, t } from "../shared/ui.mjs";
import { accountGroup, renderPool } from "./capacity.mjs";
import { chooseGroup } from "./planning.mjs";
import { els, state } from "./context.mjs";

const l = (cn, en) => document.documentElement.lang === "en" ? en : cn;
const get = id => document.getElementById(id);
const controls = [...document.querySelectorAll(".event-controls button")];
const list = get("resetEvents");
let period = 5;
let hasCooling = false;

export function wireTimeline(filters, refresh) {
  function show() {
    filters.hidden = els.allAccountsGrid.hidden = period !== 0;
    list.hidden = !period;
    controls.forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.period) === period)));
  }
  controls.forEach(b => b.onclick = () => {
    period = Number(b.dataset.period);
    show();
    list.scrollTop = 0;
    refresh();
  });
  get("viewCooling").onclick = () => {
    els.accountsTab.click();
    chooseGroup(hasCooling ? "cool" : "all");
  };
  show();
}

function remaining(at, now) {
  const m = Math.ceil((at - now) / 60000);
  const d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24;
  return [d && d + l("天","d"), h && h + l("小时","h"), !d && m%60 && m%60 + l("分","m")].filter(Boolean).join(" ");
}

function stamp(at, now) {
  const date = new Date(at);
  return q.formatDateTime(date, date.toDateString() === new Date(now).toDateString() ? "clock" : "stamp");
}

export function renderTimeline(accounts, failure) {
  const now = Date.now();
  const available = renderPool(accounts, failure, now);
  const events = [];
  let cooling = 0;
  accounts.forEach((a, index) => {
    const group = accountGroup(a, failure(a), now);
    if (group === "cool") cooling++;
    const name = state.overviewEmailsHidden ? t("账号 {0}", index + 1) : a.displayName;
    const v = a.quotaSnapshot;
    if (!v || a.needsReauth || failure(a) || v.error || a.onlineQuotaStatus?.error) return;
    const expiry = Date.parse(a.subscription?.activeUntil);
    if (expiry <= now) return;
    const windows = [v.session,v.weekly].map((w,i) => ({
      at: w?.resetsAt * 1000, left:q.displayRemainingPercent(w),
      label:q.windowTitle(i ? "weekly" : "session",w)
    })).filter(w => w.at > now && Number.isFinite(w.left));
    // A reset of just one depleted window cannot restore the account.
    const blocked = windows.filter(w => w.left <= 2);
    const last = Math.max(...blocked.map(w => w.at));
    const canRecover = group === "cool" && !(expiry <= last) &&
      !v.unknownWindow && !v.additional?.some(g => g.allowed === false || g.limitReached || g.unknownWindow ||
        [g.session,g.weekly].some(w => w && (!(w.resetsAt*1000 > now) || !(q.displayRemainingPercent(w) > 2))));
    for (const w of windows) {
      if (expiry <= w.at) continue;
      // An earlier 5h reset cannot lift an exhausted weekly limit.
      if (w.at < v.weekly?.resetsAt * 1000 && q.displayRemainingPercent(v.weekly) === 0) continue;
      const recovery = canRecover && last === w.at && blocked.find(b => b.at === last) === w;
      events.push({...w,name,recovery,check:group==="check"});
    }
  });
  events.sort((a,b) => a.at-b.at || b.left-a.left);
  const next = events.find(e => e.recovery);
  hasCooling = cooling > 0;
  setText(get("viewCooling"), cooling ? l("查看冷却账号","View cooling") + "  " + cooling + "  →" : l("管理账号  →","Accounts  →"));
  setText(get("recoveryLabel"), next ? l("下一次预计恢复","Next expected recovery") : l("当前可用账号","Available now"));
  const count = next ? events.filter(e => e.recovery && e.at === next.at).length : 0;
  setText(get("recoveryCount"), next ? stamp(next.at, now) + "    " + available + " → " + (available + count) + l(" 个可用"," available") :
    available + " / " + accounts.length + l(" 个可用"," available"));
  const other = accounts.length - available - cooling;
  const eta = next && remaining(next.at, now);
  setText(get("recoveryNote"), next ? next.name + (count > 1 ? l(" 等 " + count + " 个账号"," +" + (count - 1)) : "") +
    l(" · 还需等待 "," · in ") + eta + l("，到点需复核"," · verify at reset") :
    (cooling ? l("部分冷却时间需复核","Recovery time uncertain") : l("暂无账号冷却","No accounts cooling")) +
    "   ·   " + other + l(" 个待核实"," to verify"));
  setText(get("eventHeading"), period ? l("重置时间线","Reset timeline") : l("额度明细","Quota details"));
  const labels = [l("未来 5 小时","Next 5h"),l("未来 7 天","Next 7d"),l("明细","Details")];
  controls.forEach((btn,i) => setText(btn,labels[i]));
  if (!period) { list.replaceChildren(); return; }
  const frag = document.createDocumentFragment();
  for (const e of events) {
    if (e.at > now + period * 3600000) break;
    const row = node("div","reset-event");
    row.dataset.recovery = String(e.recovery);
    const time = node("time"), label = node("strong"), amount = node("span"), wait = node("small");
    setText(time, stamp(e.at,now));
    time.dateTime = new Date(e.at).toISOString();
    setText(label, e.name + " · " + e.label + (e.recovery ? l(" · 预计恢复"," · recovery") : l("重置"," reset")));
    label.title = label.textContent;
    setText(amount,e.check ? l("待核实","Unverified") : l("剩余 ","Left ") + Math.round(e.left) + "%");
    setText(wait,remaining(e.at,now) + l("后"," left"));
    row.append(time,label,amount,wait);
    frag.append(row);
  }
  if (!frag.childElementCount) {
    const empty = node("p","muted");
    setText(empty,l("所选时间内没有已知重置点","No known resets during this period"));
    frag.append(empty);
  }
  const scroll = list.scrollTop;
  list.replaceChildren(frag);
  list.scrollTop = scroll;
}
