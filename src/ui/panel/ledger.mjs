import { api } from "../shared/ui.mjs";
import { state } from "./context.mjs";

const id = (k) => document.getElementById(k);
const body = id("ledgerBody"),
  accounts = id("ledgerAccount"),
  range = id("ledgerRange");
const lang = (cn, en) => (document.documentElement.lang === "en" ? en : cn);
const number = (n) => n.toLocaleString("en-US");
const units = id("ledgerUnits");
const unitKey = "capyswitch.ledger.units";
let chosenUnit = "auto";
try {
  chosenUnit = localStorage.getItem(unitKey) || "auto";
} catch {}
function compact(n, reference = n) {
  const system = units.value === "auto" ? lang("mixed", "si") : units.value;
  const table =
    system === "cn"
      ? [
          [1e8, " 亿"],
          [1e4, " 万"],
        ]
      : [
          [system === "mixed" ? 1e8 : 1e9, system === "mixed" ? " 亿" : "B"],
          [1e6, "M"],
          [1e3, "K"],
        ];
  const [size, suffix] = table.find(([min]) => reference >= min) || [1, ""];
  return n === 0
    ? "0"
    : size === 1
      ? number(n)
      : Number((n / size).toFixed(2)) + suffix;
}
function amount(parent, tag, n, cls = "") {
  const value = el(parent, tag, cls, compact(n));
  value.title = number(n) + " Tokens";
  return value;
}
const day = (date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
const iso = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
const ordinal = (s) => Date.parse(s) / 86400000;
const sum = (row) => row[2] + row[4];
const svgNS = "http://www.w3.org/2000/svg";
let snapshot,
  timer,
  view = "daily",
  focusDate = "",
  rankMode = 2,
  rankLimit = 5,
  offset = 0,
  calendarWeeks = 52,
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
  const old = select.options.length
    ? select.value
    : select === accounts
      ? selected
      : fallback;
  select.replaceChildren();
  for (const [value, label] of choices)
    el(select, "option", "", label).value = value;
  select.value = choices.has(old) ? old : fallback;
}
function names(data) {
  const map = new Map([["*", lang("全部账号", "All accounts")]]);
  const rows = state.snapshot?.accounts || [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set();
  for (const [index, [key, uid]] of data.accounts.entries()) {
    const r = byId.get(uid);
    const name = state.overviewEmailsHidden
      ? lang("账号 ", "Account ") + (index + 1)
      : r?.displayName || r?.email;
    const base =
      name && !/^\d+$/.test(name)
        ? name
        : lang("账号 ", "Account ") + (name || index + 1);
    map.set(key, seen.has(base) ? base + " · " + key.slice(0, 6) : base);
    seen.add(base);
  }
  for (const [, key] of data.rows)
    if (key && !map.has(key))
      map.set(key, lang("历史账号 ", "Past account ") + key.slice(0, 6));
  map.set("", lang("未归属", "Unassigned"));
  return map;
}

let selected = "*",
  detailsOpen = false,
  active = false,
  lastDay;
function checked(at) {
  const badge = id("ledgerChecked");
  badge.textContent =
    lang("本机更新于 ", "Local · ") + new Date(at).toLocaleTimeString("en-GB");
}
// One continuous linear scale for the cells and the legend.
const colors = [[237,242,246],[152,226,211],[42,181,163],[8,126,122],[16,61,88]];
function shade(ratio) {
  const pos = ratio * (colors.length - 1);
  const k = Math.min(colors.length - 2,Math.floor(pos));
  return "rgb(" + colors[k].map((v,i) => Math.round(v + (colors[k+1][i]-v)*(pos-k))).join(",") + ")";
}
function calendarView(data, end) {
  const first = end - calendarWeeks * 7 + 1;
  const origin = first - ((first + 3) % 7);
  const days = new Map();
  for (const r of data.rows) {
    if (accounts.value !== "*" && accounts.value !== r[1]) continue;
    const d = ordinal(r[0]);
    if (d >= first-6 && d <= end) days.set(d,(days.get(d)||0)+sum(r));
  }
  const peak = Math.max(0,...[...days].filter(([d])=>d>=first).map(([,n])=>n));
  const unit = 10 ** Math.floor(Math.log10(Math.max(1,peak)));
  const cap = Math.max(1,Math.ceil(peak / unit)*unit);
  const calendar = el(body,"section","ledger-card calendar");
  const head = el(calendar,"div","ledger-title");
  el(head,"h3","",lang("活动日历","Activity"));
  const controls = el(head,"div","period-nav");
  for (const w of [13,26,52]) {
    const btn = el(controls,"button",calendarWeeks===w ? "selected" : "",w+lang(" 周","w"));
    btn.setAttribute("aria-pressed",String(calendarWeeks===w));
    btn.onclick = () => { calendarWeeks=w; focusDate=""; draw(); };
  }
  const legend = el(head,"div","heat-legend","0");
  const scale = el(legend,"div","heat-scale");
  scale.style.background = "linear-gradient(90deg,"+colors.map(c=>"rgb("+c.join(",")+")").join(",")+")";
  const needle = el(scale,"i");
  el(legend,"span","",compact(cap)+" Token");
  const dx=900/(Math.floor((end-origin)/7)+1);
  const chart = svg(el(calendar,"div","heat-wrap"),"svg",{
    viewBox:"0 0 930 136", role:"group", "aria-label":lang("每日 Token 用量","Daily tokens")
  });
  const info=el(calendar,"div","heat-info");
  const value=el(info,"strong");
  el(info,"small","",iso(first)+" – "+iso(end));
  const clear=el(info,"button","clear-day",lang("查看所选周期","Show selected period"));
  clear.onclick=()=>selectDay("");
  const read=d=>{
    const n=days.get(d)||0;
    needle.style.left=100*n/cap+"%";
    value.textContent=iso(d)+"   ·   "+number(n)+" Token";
  };
  const selected = focusDate && ordinal(focusDate);
  const restore=()=>read(selected && selected>=first && selected<=end ? selected : end);
  restore();
  chart.onmouseleave=restore;
  chart.onfocusout=restore;
  lang(["一","三","五","日"],["M","W","F","S"]).forEach((label,i)=>
    svg(chart,"text",{x:1,y:33+i*32},label));
  let last=-100;
  for(let d=first;d<=end;d++){
    const i=d-origin, x=30+Math.floor(i/7)*dx, y=22+(i%7)*16;
    const date=iso(d), n=days.get(d)||0;
    if ((date.endsWith("-01") || (d===first && +date.slice(-2)<15)) && x-last>45 && x<897) {
      const m=new Date(d*86400000).toLocaleDateString(lang("zh-CN","en-US"),{month:"short",timeZone:"UTC"});
      svg(chart,"text",{x,y:12},m);
      last=x;
    }
    const cell=svg(chart,"rect",{x,y,width:dx-3,height:13,rx:3,fill:shade(n/cap),
      class:(n ? "live-day" : "empty-day")+(d===selected?" chosen-day":""),
      role:"button",tabindex:d===(selected>=first && selected<=end ? selected : end)?0:-1,
      "aria-label":date+" · "+number(n)+" Token","aria-pressed":String(d===selected)});
    cell.onmouseenter=cell.onfocus=()=>read(d);
    cell.onclick=()=>selectDay(date);
    cell.onkeydown=e=>{
      const step={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[e.key];
      if (e.key==="Enter" || e.key===" ") { e.preventDefault(); selectDay(date); }
      if (!step || d+step<first || d+step>end) return;
      e.preventDefault();
      const next=chart.querySelectorAll("rect")[d-first+step];
      cell.setAttribute("tabindex","-1");
      next.setAttribute("tabindex","0");
      next.focus();
    };
  }
  if (selected) {
    const strip=el(calendar,"div","heat-week");
    const points=Array.from({length:7},(_,i)=>days.get(selected-6+i)||0);
    const max=Math.max(...points,1);
    el(strip,"b","",lang("截至当天 · 近 7 天","7 days ending here")+"   "+compact(points.reduce((s,n)=>s+n))+" Token");
    points.forEach((n,i)=>{
      const d=iso(selected-6+i);
      const button=el(strip,"button");
      button.title=d+" · "+number(n)+" Token";
      const bar=el(button,"i");
      bar.style.height=Math.max(2,36*n/max)+"px";
      bar.style.background=shade(Math.min(1,n/cap));
      el(button,"span","",d.slice(5));
      button.onclick=()=>selectDay(d);
    });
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
  const high = Math.max(1, ...points.map((p) => p[1]));
  const scale = 10 ** Math.floor(Math.log10(high / 4));
  const peak = Math.max(4, Math.ceil(high / 4 / scale) * scale * 4);
  const frame = el(parent, "div", "trend-frame");
  const chart = svg(frame, "svg", {
    viewBox: "0 0 570 178",
    role: "img",
    "aria-label": lang("用量趋势", "Usage trend"),
  });
  const dx = 512 / points.length;
  for (const k of [0, 0.25, 0.5, 0.75, 1]) {
    const y = 148 - k * 136;
    svg(chart, "line", {
      x1: 52,
      x2: 566,
      y1: y,
      y2: y,
      stroke: "#e9edf5",
      "stroke-dasharray": k ? "3 4" : "none",
    });
    svg(chart, "text", { x: 0, y: y + 4 }, compact(Math.round(k * peak), peak));
  }
  const line = [];
  const peakIndex = points.findIndex((p) => p[1] === high);
  const labels = Math.min(6, points.length);
  const ticks = new Set(
    Array.from({ length: labels }, (_, i) =>
      Math.round((i * (points.length - 1)) / Math.max(1, labels - 1)),
    ),
  );
  const width = Math.min(32, dx * 0.68);
  points.forEach(([d, n], i) => {
    const x = 52 + (i + 0.5) * dx,
      y = 148 - (n / peak) * 136;
    line.push([x, y]);
    if (!running || points.length === 1)
      svg(chart, "rect", {
        x: x - width / 2,
        y,
        width,
        height: 148 - y,
        rx: Math.min(width / 4, 4),
        class: i === peakIndex ? "bar peak" : "bar",
      });
    if (ticks.has(i))
      svg(
        chart,
        "text",
        { x: Math.max(64, Math.min(x, 547)), y: 171, "text-anchor": "middle" },
        iso(d).slice(5).replace("-", "/"),
      );
  });
  if (running && points.length > 1) {
    const grad = svg(svg(chart, "defs", {}), "linearGradient", {
      id: "trend-fill",
      x1: 0,
      x2: 0,
      y1: 0,
      y2: 1,
    });
    [0, 1].forEach((k) =>
      svg(grad, "stop", {
        offset: k,
        "stop-color": "#486bf4",
        "stop-opacity": k ? 0.015 : 0.23,
      }),
    );
    svg(chart, "polygon", {
      points: [...line, [line.at(-1)[0], 148], [line[0][0], 148]].join(" "),
      fill: "url(#trend-fill)",
    });
    svg(chart, "polyline", {
      points: line.join(" "),
      fill: "none",
      stroke: "#4363ed",
      "stroke-linejoin": "round",
      "stroke-width": 2.7,
    });
  }
  const tooltip = el(frame, "div", "trend-tip");
  tooltip.hidden = true;
  points.forEach(([d, n], i) => {
    const hit = svg(chart, "rect", {
      x: 52 + i * dx,
      y: 3,
      width: dx,
      height: 148,
      class: "hit",
    });
    hit.onpointerenter = () => {
      const date =
        iso(d) +
        (weekly ? " – " + iso(Math.min(end, d + 6 - ((d + 3) % 7))) : "");
      tooltip.replaceChildren();
      el(tooltip, "small", "", date);
      el(tooltip, "b", "", number(n) + " Tokens");
      tooltip.hidden = false;
      const center = (line[i][0] * frame.clientWidth) / 570;
      tooltip.style.left =
        Math.max(
          0,
          Math.min(
            center - tooltip.offsetWidth / 2,
            frame.clientWidth - tooltip.offsetWidth,
          ),
        ) + "px";
    };
    hit.onpointerleave = () => {
      tooltip.hidden = true;
    };
  });
  if (high === 1 && !acc)
    el(
      frame,
      "span",
      "empty-trend",
      lang("所选时段暂无用量", "No usage in this period"),
    );
}
const paths = {
  total: "M12 2 22 12 12 22 2 12Z",
  input: "M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6M3 12h13M10 6l6 6-6 6",
  output: "M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6M8 12h13m-6-6 6 6-6 6",
  reason:
    "M9 18c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9H9Zm1 4h4m-4-12 2 2 2-2m-2 2v6",
  cache:
    "M5 19 19 5M9 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm11 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  streak: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4",
  peak: "M3 17 10 10 14 14 21 6M15 6h6v6",
  average: "M4 18V9m5 9V4m6 14v-6m5 6V7",
};
function symbol(parent, key) {
  const box = el(parent, "i", "stat-icon");
  const icon = svg(box, "svg", {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.9,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": true,
  });
  svg(icon, "path", { d: paths[key] });
}
// Use the same date buckets for each sparkline. A rate is the ratio of sums,
// not the mean of daily percentages. The streak series uses each bucket's end.
function spark(tile, values, period, label) {
  const frame = el(tile, "div", "spark");
  frame.title =
    label +
    " · " +
    lang("每 " + period + " 天一个点", period + " days per point");
  const plot = svg(frame, "svg", {
    viewBox: "0 0 240 36",
    preserveAspectRatio: "none",
    "aria-hidden": true,
  });
  const high = Math.max(...values, 1);
  const pts = values.map((n, i) => [
    (240 * i) / Math.max(values.length - 1, 1),
    34 - (30 * n) / high,
  ]);
  if (pts.length === 1) pts.push([240, pts[0][1]]);
  // Horizontal tangents keep the curve within each pair of measurements.
  let d = "M" + pts[0];
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i],
      [px, py] = pts[i - 1],
      mid = (x + px) / 2;
    d += " C" + mid + "," + py + " " + mid + "," + y + " " + x + "," + y;
  }
  svg(plot, "path", {
    d: d + " V36 H0 Z",
    fill: "currentColor",
    opacity: 0.15,
  });
  svg(plot, "path", {
    d,
    stroke: "currentColor",
    "stroke-width": 2,
    "vector-effect": "non-scaling-stroke",
    fill: "none",
  });
}
function metrics(
  parent,
  { from, end, today, peak, days, details, total, longest, streak },
) {
  const span = end - from + 1,
    step = Math.ceil(span / 26),
    data = [];
  let current = 0,
    input = 0,
    cached = 0,
    output = 0,
    reasoning = 0;
  for (let d = from; d <= end; d++) {
    if ((d - from) % step === 0)
      data.push({ input: 0, output: 0, cached: 0, reason: 0 });
    const bucket = data.at(-1);
    const [i, c, o, r] = details.get(iso(d)) || [0, 0, 0, 0];
    current = days.has(d) ? current + 1 : 0;
    input += i;
    cached += c;
    output += o;
    reasoning += r;
    bucket.input += i;
    bucket.cached += c;
    bucket.output += o;
    bucket.reason += r;
    bucket.total = bucket.input + bucket.output;
    bucket.uncached = bucket.input - bucket.cached;
    bucket.cache = bucket.input ? bucket.cached / bucket.input : 0;
    bucket.streak = current;
  }
  const summary = el(parent, "div", "stat summary-stat");
  const title = el(summary, "div", "stat-top");
  el(title, "b", "", lang("使用概览", "Overview"));
  el(title, "small", "", span + lang(" 天", " days"));
  const daily = Math.round(total / span);
  for (const [key, label, val] of [
    ["average", lang("日均用量", "Daily avg"), daily],
    ["peak", lang("单日峰值", "Daily peak"), peak],
    ["streak", lang("活跃天数", "Active days"), days.size],
  ]) {
    const row = el(summary, "div", "stat-row " + key);
    symbol(row, key);
    el(row, "span", "", label);
    if (key === "streak") el(row, "b", "", val + lang(" 天", " d"));
    else amount(row, "b", val);
    if (key === "peak" && peak)
      row.title = iso([...days].find(([, n]) => n === peak)[0]);
  }
  const rate = input ? ((cached / input) * 100).toFixed(2) + "%" : "—";
  const extra = (label, n) => label + " " + compact(n);
  const cards = [
    [
      "input",
      lang("未缓存输入", "Uncached input"),
      input - cached,
      extra(lang("总输入", "Total input"), input),
      input,
    ],
    [
      "total",
      lang("累计 Token", "Total tokens"),
      total,
      extra(lang("输入", "Input"), input) +
        "   ·   " +
        extra(lang("输出", "Output"), output),
      null,
    ],
    [
      "output",
      lang("输出 Token", "Output tokens"),
      output,
      extra(lang("其中推理", "Reasoning"), reasoning),
      reasoning,
    ],
    [
      "reason",
      lang("推理 Token", "Reasoning tokens"),
      reasoning,
      output
        ? lang("占输出 ", "Of output ") +
          ((reasoning / output) * 100).toFixed(1) +
          "%"
        : "—",
      null,
    ],
    [
      "cache",
      lang("缓存占比", "Cached share"),
      rate,
      extra(lang("缓存读取", "Cache read"), cached),
      cached,
    ],
    [
      "streak",
      end === today
        ? lang("当前连续", "Current streak")
        : lang("期末连续", "Ending streak"),
      streak + lang(" 天", " d"),
      lang("最长连续 ", "Longest ") + longest + lang(" 天", " days"),
      null,
    ],
  ];
  for (const [key, label, val, sub, exact] of cards) {
    const tile = el(parent, "div", "stat " + key);
    const header = el(tile, "div", "stat-top");
    el(header, "span", "", label);
    symbol(header, key);
    if (typeof val === "number") amount(tile, "strong", val);
    else el(tile, "strong", "", val);
    const note = el(tile, "div", "stat-note", sub);
    note.title = exact !== null ? number(exact) + " Tokens" : sub;
    spark(
      tile,
      data.map((bucket) => bucket[key === "input" ? "uncached" : key]),
      step,
      label,
    );
  }
}
function draw() {
  const data = snapshot;
  if (!data?.rows) return;
  const labels = names(data);
  const formats = new Map([
    ["auto", lang("自动单位", "Auto units")],
    ["cn", "万 / 亿"],
    ["si", "K / M / B"],
  ]);
  options(units, formats, formats.has(chosenUnit) ? chosenUnit : "auto");
  units.title = lang(
    "数字单位 · 悬停查看精确值",
    "Number format · hover for exact counts",
  );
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
  const paged = ["7","30","90","365"].includes(range.value);
  const from =
    range.value === "month"
      ? ordinal(iso(today).slice(0, 7) + "-01")
      : range.value === "week"
        ? today - ((today + 3) % 7)
        : yr
          ? ordinal(yr + "-01-01")
          : range.value === "all"
            ? Math.min(today, ordinal(data.rows[0]?.[0] || iso(today)))
            : today - Number(range.value) + 1 - offset;
  const end = yr ? Math.min(today, ordinal(yr + "-12-31")) : today - offset;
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
  const rankScroll = body.querySelector(".rank-list")?.scrollTop || 0;
  body.replaceChildren();

  id("ledgerHeading").textContent = lang("用量分析", "Usage analysis");
  id("ledgerRefresh").title = lang("刷新本机记录", "Refresh local records");
  checked(data.updated);
  if (data.errors || data.trackingError)
    el(
      body,
      "p",
      "ledger-error",
      lang("部分日志或切换记录读取失败", "Incomplete logs or switches"),
    );
  const kpis = el(body, "section", "ledger-kpis");
  metrics(kpis, {
    from,
    end,
    today,
    peak,
    days,
    details,
    total,
    longest,
    streak,
  });
  const heading = el(body, "div", "ledger-section");
  el(heading, "h3", "", lang("用量分析", "Usage analysis"));
  el(heading, "small", "", iso(from) + "  –  " + iso(end));
  const nav = el(heading, "div", "period-nav");
  for (const size of [7,30]) {
    const btn = el(nav,"button",range.value === String(size) ? "selected" : "",size + lang(" 天"," days"));
    btn.onclick = () => { range.value = String(size); range.onchange(); };
  }
  if (paged) {
    for (const step of [1,-1]) {
      const btn = el(nav, "button", "", step === 1 ? "‹" : "›");
      btn.title = step === 1 ? lang("上一周期","Previous period") : lang("下一周期","Next period");
      btn.disabled = step === 1 ? from <= ordinal(data.rows[0]?.[0] || iso(today)) : offset === 0;
      btn.onclick = () => { offset += step * Number(range.value); focusDate = ""; draw(); };
    }
  }
  const grid = el(body, "div", "ledger-grid");
  const activity = el(grid, "section", "ledger-card activity");
  const header = el(activity, "div", "ledger-title");
  el(header, "h3", "", lang("用量趋势", "Usage trend"));
  const modes = el(header, "div", "ledger-modes");
  for (const [m, label] of [
    ["daily", lang("每日", "Daily")],
    ["weekly", lang("每周", "Weekly")],
    ["total", lang("累计", "Cumulative")],
  ]) {
    const button = el(modes, "button", view === m ? "selected" : "", label);
    button.setAttribute("aria-pressed", String(view === m));
    button.onclick = () => {
      view = m;
      draw();
    };
  }
  trend(activity, days, from, end);
  const rank = el(grid, "section", "ledger-card rank");
  const top = el(rank, "div", "ledger-title");
  el(top, "h3", "", lang("账号用量", "By account"));
  const tip = el(
    top,
    "small",
    "account-info",
    lang("按切换时间估算", "Estimated"),
  );
  tip.title = lang(
    "按本机切换时间估算。历史记录不足时标为未归属，同时使用多个账号可能产生偏差。",
    "Estimated by local switches. Missing history is unassigned. Concurrent usage may affect attribution.",
  );
  const list = el(rank, "div", "rank-list");
  const sorted = [...labels]
    .slice(1)
    .sort(([a], [b]) =>
      !a ? 1 : !b ? -1 : (totals.get(b) || 0) - (totals.get(a) || 0),
    );
  const max = Math.max(1, ...sorted.map(([k]) => (k ? totals.get(k) || 0 : 0)));
  for (const [key, label] of sorted) {
    const b = el(
      list,
      "button",
      "ledger-rank" +
        (accounts.value === key ? " chosen" : "") +
        (key ? "" : " unknown"),
    );
    const n = totals.get(key) || 0;
    b.setAttribute("aria-pressed", String(accounts.value === key));
    el(b, "span", "", label).title = label;
    amount(b, "b", n);
    if (key) {
      const meter = el(b, "progress");
      meter.max = max;
      meter.value = n;
      meter.setAttribute("aria-hidden", "true");
    } else b.title = tip.title;
    b.onclick = () => {
      accounts.value = accounts.value === key ? "*" : key;
      accounts.onchange();
    };
  }
  calendarView(data,end);
  breakdown(data, from, end);
  const hist = el(body, "details", "ledger-card history");
  hist.open = detailsOpen;
  hist.ontoggle = () => {
    if (!hist.isConnected || detailsOpen === hist.open) return;
    detailsOpen = hist.open;
    if (detailsOpen) populateTable(hist, details);
    else {
      hist
        .querySelectorAll(":scope > :not(summary)")
        .forEach((element) => element.remove());
      historyLimit = 30;
    }
  };
  const summary = el(hist, "summary", "", lang("每日明细", "Daily history"));
  el(summary, "small", "", details.size + lang(" 个活跃日", " active days"));
  if (detailsOpen) populateTable(hist, details);
  body.scrollTop = scroll;
  list.scrollTop = rankScroll;
}
function selectDay(date) {
  focusDate = date;
  rankLimit = 5;
  draw();
  const card=body.querySelector(".breakdown");
  const calendar=body.querySelector(".calendar");
  if (calendar.getBoundingClientRect().bottom < body.getBoundingClientRect().top)
    card.scrollIntoView({block:"start"});
  else calendar.scrollIntoView({block:"start"});
}

function breakdown(data, from, end) {
  const box = el(body, "section", "ledger-card breakdown");
  const head = el(box, "div", "ledger-title");
  el(head,"h3","",lang("用量排行","Usage ranking"));
  if (focusDate) el(head,"button","clear-day",focusDate+" ×").onclick = () => selectDay("");
  else el(head,"small","",iso(from)+" – "+iso(end));
  const controls = el(head,"div","period-nav");
  for (const [idx,label] of [[2,lang("按会话","Chat")],[3,lang("按模型","Model")]]) {
    el(controls,"button",rankMode === idx ? "selected":"",label).onclick = () => {
      rankMode = idx; rankLimit = 5; draw();
    };
  }
  const grouped = new Map();
  let total = 0;
  for (const row of data.breakdown || []) {
    if (accounts.value !== "*" && row[1] !== accounts.value) continue;
    if (focusDate ? row[0] !== focusDate : ordinal(row[0]) < from || ordinal(row[0]) > end) continue;
    const key = row[rankMode];
    const item = grouped.get(key) || { input:0, output:0, total:0, events:0 };
    item.input += row[4];
    item.output += row[5];
    item.total += row[4] + row[5];
    total += row[4] + row[5];
    item.events += row[6];
    grouped.set(key,item);
  }
  if (!total) {
    el(box,"p","ledger-note",lang("这段时间没有可分析的记录","No activity in this period"));
    return;
  }
  const items = [...grouped].sort((a,b) => b[1].total-a[1].total);
  const top = el(box,"div","rank-summary");
  el(top,"span","",lang("共 ","Total ") + compact(total) + " Tokens");
  el(top,"span","",lang("首位占比 ","Top share ") + (100*items[0][1].total/total).toFixed(1) + "%");
  el(top,"span","",lang("本机用量记录 ","Local events ") + number(items.reduce((s,[,v]) => s+v.events,0)));
  for (const [key,item] of items.slice(0,rankLimit)) {
    const name = !key ? lang("未识别","Unknown") : rankMode === 3 ? key :
      (!state.overviewEmailsHidden && data.titles?.[key]) || lang("会话 ","Chat ") + key.slice(-8);
    const row = el(box,"div","usage-row");
    el(row,"b","",name).title = name;
    const track = el(row,"div","share-track");
    const fill = el(track,"i");
    fill.style.width = 100 * item.total / total + "%";
    el(row,"span","",(100*item.total/total).toFixed(1) + "%");
    amount(row,"strong",item.total);
    el(row,"small","",lang("输入 ","In ")+compact(item.input)+"   ·   "+lang("输出 ","Out ")+compact(item.output));
  }
  if (items.length > rankLimit) el(box,"button","ghost-btn",lang("显示更多","More")).onclick = () => {
    rankLimit += 10; draw();
  };
}

function populateTable(hist, details) {
  const highest = [...details].sort((a,b) => b[1][0]+b[1][2]-a[1][0]-a[1][2])[0];
  if (highest) {
    const mean = [...details.values()].reduce((s,[i,,o]) => s+i+o,0) / details.size;
    el(hist,"div","rank-summary",lang("活跃日均 ","Active day mean ") + compact(Math.round(mean)) +
      "    ·    " + lang("峰值 ","Peak ") + highest[0] + "    ·    " + compact(highest[1][0]+highest[1][2]) + " Tokens");
  }
  const wrap = el(hist, "div", "ledger-table"),
    table = el(wrap, "table"),
    head = el(table, "thead"),
    tr = el(head, "tr");
  for (const h of lang(
    "日期 总量 较昨日 输入 缓存率 输出 推理占比",
    "Date Total Change Input Cache Output Reasoning",
  ).split(" "))
    el(tr, "th", "", h);
  const tbody = el(table, "tbody");
  for (const [date, [i, c, o, r]] of [...details]
    .reverse()
    .slice(0, historyLimit)) {
    const line = el(tbody, "tr");
    const prev = details.get(iso(ordinal(date)-1));
    const diff = prev && (i+o)/(prev[0]+prev[2])-1;
    const link = el(el(line,"td"),"button","day-link",date);
    link.onclick = () => selectDay(date);
    amount(line,"td",i+o);
    el(line,"td",diff > 0 ? "up" : "down",prev ? (diff > 0 ? "+" : "") + (100*diff).toFixed(1)+"%" : "—");
    for (const [n,part] of [[i,c],[o,r]]) {
      amount(line,"td",n);
      el(line,"td","",n ? (100*part/n).toFixed(1)+"%" : "—").title = number(part) + " Tokens";
    }
  }
  if (details.size > historyLimit)
    el(hist, "button", "ghost-btn", lang("显示更多", "Show more")).onclick =
      () => {
        historyLimit += 60;
        draw();
      };
}
async function load(force = false) {
  clearTimeout(timer);
  const ticket = ++generation;
  let wait = 10000;
  try {
    const v = await api.tokenLedger(force, snapshot?.version || 0);
    if (ticket !== generation) return;
    const currentDay = day(new Date());
    if (v.unchanged && snapshot) {
      snapshot.updated = v.updated;
      if (lastDay !== currentDay) draw();
      else checked(v.updated);
    } else if (v.loading) {
      body.textContent = lang("正在整理本机日志…", "Indexing local logs…");
      wait = 1200;
    } else if (!v.rows) throw Error();
    else {
      const changed = snapshot?.version !== v.version;
      snapshot = v;
      if (changed || force || !body.childElementCount) draw();
      if (force) wait = 1300;
    }
    lastDay = currentDay;
  } catch {
    if (ticket === generation) snapshot = null;
    if (ticket === generation)
      body.textContent = lang(
        "暂时无法读取本地用量，请刷新重试。",
        "Local usage unavailable. Refresh to retry.",
      );
  }
  if (ticket === generation) timer = setTimeout(() => load(), wait);
}
units.onchange = () => {
  chosenUnit = units.value;
  try {
    localStorage.setItem(unitKey, chosenUnit);
  } catch {}
  draw();
};
accounts.onchange = range.onchange = () => {
  selected = accounts.value;
  focusDate = "";
  rankLimit = 5;
  offset = 0;
  if (["1", "7", "week"].includes(range.value)) view = "daily";
  historyLimit = 30;
  draw();
  body.scrollTop = 0;
};
id("ledgerRefresh").onclick = () => load(true);

function syncVisibility() {
  clearTimeout(timer);
  generation++;
  snapshot = null;
  if (active && !document.hidden) load();
  else {
    body.replaceChildren();
    accounts.replaceChildren();
    id("ledgerChecked").textContent = "";
  }
}
document.addEventListener("visibilitychange", syncVisibility);
export function ledgerVisible(visible) {
  active = visible;
  syncVisibility();
}
