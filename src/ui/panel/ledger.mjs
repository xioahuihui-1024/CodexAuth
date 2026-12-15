import { api } from "../shared/ui.mjs";
import { state } from "./context.mjs";

const id = (k) => document.getElementById(k);
const body = id("ledgerBody"),
  accounts = id("ledgerAccount"),
  range = id("ledgerRange");
const lang = (cn, en) => (document.documentElement.lang === "en" ? en : cn);
const number = (n) => n.toLocaleString("en-US");
const compact = (n) =>
  n >= 1e9
    ? (n / 1e9).toFixed(2) + "B"
    : n >= 1e6
      ? (n / 1e6).toFixed(2) + "M"
      : n >= 1e4
        ? (n / 1e3).toFixed(1) + "K"
        : number(n);
const day = (date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
const iso = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
const ordinal = (s) => Date.parse(s) / 86400000;
const sum = (row) => row[2] + row[4];
const svgNS = "http://www.w3.org/2000/svg";
let snapshot,
  timer,
  view = "daily",
  historyLimit = 30,
  generation = 0;
function el(parent, tag, cls = "", label) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (label !== undefined) e.textContent = label;
  parent.append(e);
  return e;
}
function svg(parent, tag, attrs, label) {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (label !== undefined) e.textContent = label;
  parent.append(e);
  return e;
}
function options(select, choices, fallback) {
  const old = select.options.length ? select.value : fallback;
  select.replaceChildren();
  for (const [value, label] of choices)
    el(select, "option", "", label).value = value;
  select.value = choices.has(old) ? old : fallback;
}
function names(data) {
  const map = new Map([["*", lang("全部账号", "All accounts")]]);
  const rows = state.snapshot?.accounts || [];
  for (const [key, uid] of data.accounts) {
    const i = rows.findIndex((r) => r.id === uid),
      r = rows[i];
    const name = state.overviewEmailsHidden
      ? lang("账号 ", "Account ") + (i + 1)
      : r?.displayName || r?.email;
    map.set(key, (name || lang("账号", "Account")) + " · " + key.slice(0, 6));
  }
  for (const [, key] of data.rows)
    if (key && !map.has(key))
      map.set(key, lang("历史账号 ", "Past account ") + key.slice(0, 6));
  map.set("", lang("未归属", "Unassigned"));
  return map;
}
function heat(parent, days, start, end, peak) {
  const first = Math.max(start, end - 363);
  const origin = first - ((first + 3) % 7);
  const cols = Math.floor((end - origin) / 7) + 1;
  const w = 750,
    dx = w / Math.max(12, cols);
  const chart = svg(parent, "svg", {
    viewBox: "0 0 750 122",
    role: "img",
    "aria-label": lang("活动热力图", "Activity heatmap"),
  });
  let last = -100;
  for (let d = first; d <= end; d++) {
    const i = d - origin,
      x = Math.floor(i / 7) * dx,
      y = (i % 7) * 14;
    const date = iso(d),
      n = days.get(d) || 0;
    if ((date.endsWith("-01") || d === first) && x - last > 49 && x < 713) {
      svg(chart, "text", { x, y: 115 }, date.slice(2, 7));
      last = x;
    }
    const bin = !n ? 0 : 1 + Math.min(3, Math.floor(4 * Math.sqrt(n / peak)));
    const cell = svg(chart, "rect", {
      x,
      y,
      width: dx - 2,
      height: 12,
      rx: 3,
      class: "heat" + bin,
    });
    svg(cell, "title", {}, date + "  ·  " + number(n));
  }
}
function trend(parent, days, start, end) {
  const weekly = view === "weekly",
    running = view === "total";
  const points = [];
  let acc = 0;
  for (let d = start; d <= end; d++) {
    const n = days.get(d) || 0;
    acc += n;
    if (weekly && points.length && (d + 3) % 7 !== 0) points.at(-1)[1] += n;
    else points.push([d, running ? acc : n]);
  }
  const peak = Math.max(1, ...points.map((p) => p[1]));
  const chart = svg(parent, "svg", {
    viewBox: "0 0 750 162",
    role: "img",
    "aria-label": lang("用量趋势", "Usage trend"),
  });
  const dx = 680 / points.length;
  for (const k of [0, 0.5, 1]) {
    const y = 133 - k * 117;
    svg(chart, "line", {
      x1: 64,
      x2: 748,
      y1: y,
      y2: y,
      stroke: "var(--line-soft)",
    });
    svg(chart, "text", { x: 0, y: y + 4 }, compact(Math.round(k * peak)));
  }
  const line = [];
  points.forEach(([d, n], i) => {
    const x = 64 + i * dx,
      y = 133 - (n / peak) * 117;
    line.push([x + dx / 2, y]);
    if (!running)
      svg(chart, "rect", {
        x: x + dx * 0.12,
        y,
        width: dx * 0.76,
        height: 133 - y,
        rx: Math.min(dx / 4, 3),
        class: "bar",
      });
    if (i % Math.ceil(points.length / 8) === 0 && x < 710)
      svg(chart, "text", { x, y: 154 }, iso(d).slice(5));
  });
  if (running)
    svg(chart, "polyline", {
      points: line.join(" "),
      fill: "none",
      stroke: "#078365",
      "stroke-width": 2.5,
    });
  points.forEach(([d, n], i) => {
    const hit = svg(chart, "rect", {
      x: 64 + i * dx,
      y: 8,
      width: dx,
      height: 126,
      class: "hit",
    });
    svg(
      hit,
      "title",
      {},
      iso(d) +
        (weekly ? " – " + iso(Math.min(end, d + 6 - ((d + 3) % 7))) : "") +
        "  ·  " +
        number(n),
    );
  });
}
function draw() {
  const data = snapshot;
  if (!data?.rows) return;
  const labels = names(data);
  options(accounts, labels, "*");
  const today = day(new Date());
  const spans = new Map([
    ["all", lang("全部历史", "All time")],
    ["month", lang("本月", "This month")],
    ["week", lang("本周", "This week")],
    ["1", lang("今天", "Today")],
    ["7", lang("近 7 天", "Last 7 days")],
    ["30", lang("近 30 天", "Last 30 days")],
    ["90", lang("近 90 天", "Last 90 days")],
    ["365", lang("近一年", "Last year")],
  ]);
  for (const [date] of data.rows)
    spans.set("y" + date.slice(0, 4), date.slice(0, 4));
  options(range, spans, "all");
  const yr = range.value.startsWith("y") ? range.value.slice(1) : null;
  const from =
    range.value === "month"
      ? ordinal(iso(today).slice(0, 7) + "-01")
      : range.value === "week"
        ? today - ((today + 3) % 7)
        : yr
          ? ordinal(yr + "-01-01")
          : range.value === "all"
            ? Math.min(today, ordinal(data.rows[0]?.[0] || iso(today)))
            : today - Number(range.value) + 1;
  const end = yr ? Math.min(today, ordinal(yr + "-12-31")) : today;
  const rows = data.rows.filter(
    (r) => ordinal(r[0]) >= from && ordinal(r[0]) <= end,
  );
  const days = new Map(),
    details = new Map(),
    totals = new Map();
  let total = 0;
  for (const row of rows) {
    const [date, key] = row,
      d = ordinal(date),
      n = sum(row);
    totals.set(key, (totals.get(key) || 0) + n);
    if (accounts.value !== "*" && key !== accounts.value) continue;
    total += n;
    days.set(d, (days.get(d) || 0) + n);
    const item = details.get(date) || [0, 0, 0, 0, 0];
    item.forEach((_, i) => (item[i] += row[i + 2]));
    details.set(date, item);
  }
  let streak = 0,
    longest = 0;
  for (let d = from; d <= end; d++) {
    streak = days.has(d) ? streak + 1 : 0;
    longest = Math.max(streak, longest);
  }
  const peak = Math.max(0, ...days.values());
  const scroll = body.scrollTop;
  body.replaceChildren();
  const status = el(
    body,
    "div",
    "ledger-note",
    iso(from) +
      " — " +
      iso(end) +
      "   ·   " +
      lang("本机日志", "Local logs") +
      "   ·   " +
      new Date(data.updated).toLocaleTimeString(),
  );
  if (data.errors || data.trackingError)
    el(
      status,
      "strong",
      "",
      lang("  部分日志或切换记录读取失败", "  Incomplete logs or switches"),
    );
  const kpis = el(body, "div", "ledger-kpis");
  for (const [v, label] of [
    [total, lang("累计 Token 数", "Total tokens")],
    [peak, lang("单日用量峰值", "Daily peak")],
    [longest, lang("最长连续天数", "Longest streak")],
    [streak, lang("期末连续天数", "Ending streak")],
  ]) {
    const k = el(kpis, "div");
    el(k, "strong", "", number(v));
    el(k, "small", "", label);
  }
  const activity = el(body, "section", "ledger-card");
  const header = el(activity, "div", "ledger-title");
  el(header, "h3", "", lang("Token 活动", "Token activity"));
  const modes = el(header, "div", "ledger-modes");
  for (const [m, label] of [
    ["daily", lang("每日", "Daily")],
    ["weekly", lang("每周", "Weekly")],
    ["total", lang("累计", "Cumulative")],
  ]) {
    const b = el(modes, "button", view === m ? "selected" : "", label);
    b.onclick = () => {
      view = m;
      draw();
    };
  }
  if (!total)
    el(
      activity,
      "p",
      "ledger-note",
      lang("此范围暂无可归属的记录", "No attributed activity in this range"),
    );
  if (end - from >= 364)
    el(
      activity,
      "small",
      "ledger-note",
      lang("热力图显示所选时段最后 52 周", "Heatmap shows the final 52 weeks"),
    );
  if (end - from >= 27) heat(activity, days, from, end, peak);
  trend(activity, days, from, end);
  const rank = el(body, "section", "ledger-card");
  el(
    rank,
    "h3",
    "",
    lang("各账号用量 · 所选时段", "Accounts · selected period"),
  );
  const max = Math.max(1, ...totals.values());
  for (const [key, label] of [...labels]
    .slice(1)
    .sort((a, b) => (totals.get(b[0]) || 0) - (totals.get(a[0]) || 0))) {
    const b = el(
      rank,
      "button",
      "ledger-rank" + (accounts.value === key ? " chosen" : ""),
    );
    const n = totals.get(key) || 0;
    el(b, "span", "", label).title = label;
    const meter = el(b, "progress");
    meter.max = max;
    meter.value = n;
    el(b, "b", "", number(n));
    b.onclick = () => {
      accounts.value = accounts.value === key ? "*" : key;
      accounts.onchange();
    };
  }
  el(
    rank,
    "p",
    "ledger-note",
    lang(
      "按本机账号切换时间估算。缺少切换记录的历史单列，跨账号并发可能偏差。",
      "Estimated by local switch times. Missing history is separate. Concurrent accounts may affect attribution.",
    ),
  );
  const hist = el(body, "section", "ledger-card");
  el(hist, "h3", "", lang("每日明细", "Daily history"));
  el(
    hist,
    "p",
    "ledger-note",
    lang(
      "总量为输入加输出。缓存计入输入，推理计入输出。",
      "Total = input + output. Cached and reasoning tokens are included.",
    ),
  );
  const wrap = el(hist, "div", "ledger-table"),
    table = el(wrap, "table"),
    head = el(table, "thead"),
    tr = el(head, "tr");
  for (const h of lang(
    "日期 总量 输入 其中缓存 输出 其中推理",
    "Date Total Input Cached Output Reasoning",
  ).split(" "))
    el(tr, "th", "", h);
  const tbody = el(table, "tbody");
  for (const [date, [i, c, o, r]] of [...details]
    .reverse()
    .slice(0, historyLimit)) {
    const line = el(tbody, "tr");
    for (const v of [date, ...[i + o, i, c, o, r].map(number)])
      el(line, "td", "", v);
  }
  if (details.size > historyLimit)
    el(hist, "button", "ghost-btn", lang("显示更多", "Show more")).onclick =
      () => {
        historyLimit += 60;
        draw();
      };
  body.scrollTop = scroll;
}
async function load(force = false) {
  clearTimeout(timer);
  const ticket = ++generation;
  let wait = 10000;
  try {
    const v = await api.tokenLedger(force);
    if (ticket !== generation) return;
    if (v.loading) {
      body.textContent = lang("正在整理本机日志…", "Indexing local logs…");
      wait = 1200;
    } else if (!v.rows) throw Error();
    else {
      const changed = snapshot?.updated !== v.updated;
      snapshot = v;
      if (changed || force || !body.childElementCount) draw();
      if (force) wait = 1300;
    }
  } catch {
    if (ticket === generation)
      body.textContent = lang(
        "暂时无法读取本地用量，请刷新重试。",
        "Local usage unavailable. Refresh to retry.",
      );
  }
  if (ticket === generation) timer = setTimeout(() => load(), wait);
}
accounts.onchange = range.onchange = () => {
  historyLimit = 30;
  draw();
  body.scrollTop = 0;
};
id("ledgerRefresh").onclick = () => load(true);
export function ledgerVisible(active) {
  clearTimeout(timer);
  generation++;
  if (active) {
    snapshot = null;
    load(true);
  } else {
    body.replaceChildren();
    accounts.replaceChildren();
  }
}
