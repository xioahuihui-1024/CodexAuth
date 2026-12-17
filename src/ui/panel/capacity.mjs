import { q, node } from "../shared/ui.mjs";

const l = (zh, en) => document.documentElement.lang === "en" ? en : zh;
const hours = h => h < 1 ? Math.ceil(h * 60) + l(" 分钟", " min") : h.toFixed(1) + l(" 小时", " h");

export function capacity(a, failure, now = Date.now()) {
  const v = a.quotaSnapshot;
  if (a.needsReauth || a.banned || a.disabled || failure || a.onlineQuotaStatus?.error || v?.error)
    return { reason: l("验证异常", "Check failed") };
  if (Date.parse(a.subscription?.activeUntil) <= now) return { reason: l("订阅日期已过", "Past expiry") };
  const checked = Date.parse(v?.checkedAt);
  if (!(checked <= now + 60000 && now - checked <= 3600000))
    return { reason: l("需刷新", "Refresh needed") };
  if (v.session?.windowMinutes !== 300 || v.weekly?.windowMinutes !== 10080)
    return { reason: l("周期不可比", "Other windows") };
  const left = [v.session, v.weekly].map(w => w.resetsAt * 1000 > now ? q.displayRemainingPercent(w) : null);
  if (!left.every(Number.isFinite)) return { reason: l("等待复核", "Unverified") };
  if (Math.min(...left) <= 2) return { reason: l("接近用尽", "Depleted"), empty: true };
  if (a.eligible === false || v.allowed === false || v.limitReached || v.unknownWindow) return { reason: l("暂不可切换", "Excluded") };
  return { left, plan: q.formatPlanType(a.planType || v.planType), cached: v.isCachedSnapshot || v.source === "account-cache" };
}

export function accountGroup(a, failure, now) {
  const info = capacity(a, failure, now);
  if (info.left) return "ready";
  if (info.empty && [a.quotaSnapshot.session, a.quotaSnapshot.weekly].some(w => q.displayRemainingPercent(w) === 0)) return "cool";
  return "check";
}

export function renderPool(accounts, failure, now = Date.now()) {
  const pool = document.querySelector("#pool");
  const items = accounts.map(a => capacity(a, failure(a), now)).filter(x => x.left);
  const current = accounts.find(a => a.isActive);
  const plan = current && capacity(current, failure(current), now).plan;
  const similar = items.filter(x => x.plan === plan && plan !== "--");
  const rates = ["session","weekly"].map(k => {
    const trend = current?.quotaPace?.[k];
    return trend?.rate > 0 && trend.at <= now && now - trend.at < 900000 ? trend.rate : null;
  });
  const valid = rates.some(x => x > 0) && similar.length;
  const partial = !rates[0] ? l("仅周额度","Weekly only") : !rates[1] ? l("仅5小时","5h only") : "";
  const runtime = valid && similar.reduce((h, x) => h + Math.min(...rates.map((r,i) => r ? x.left[i]/r : Infinity)), 0);
  const parts = [];
  function add(parent, tag, value, cls) {
    const child = node(tag, cls);
    child.textContent = value;
    parent.append(child);
    return child;
  }
  function tile(label, value, detail, ratio) {
    const section = node("article");
    add(section, "span", label);
    add(section, "strong", value);
    if (ratio != null) {
      const track = node("div");
      const bar = node("i");
      bar.style.width = Math.min(100, ratio * 100) + "%";
      track.append(bar);
      section.append(track);
    }
    add(section, "small", detail);
    parts.push(section);
    return section;
  }
  const n = items.length;
  const cooling = accounts.filter(a => accountGroup(a, failure(a), now) === "cool").length;
  const first = tile(l("可用账号","Available"), n + " / " + accounts.length,
    l("冷却 ","Cooling ") + cooling + l(" · 待核实 "," · Check ") + (accounts.length - n - cooling), n / (accounts.length || 1));
  first.title = l("按最近 1 小时快照估算。排除已知异常、过期、不可切换、窗口不全及剩余 ≤ 2% 的账号。无法实时确认封禁。","Last hour only. Excludes failed, expired, blocked, incomplete or ≤2% accounts. Bans are not checked live.");
  first.title += l(" 缓存账号 "," Cached accounts ") + items.filter(x => x.cached).length;
  for (const i of [0,1]) {
    const full = items.reduce((s,x) => s + x.left[i],0)/100;
    const avg = full / (n || 1);
    const card = tile(i ? l("周额度合计","Weekly pool") : l("5 小时额度合计","5h pool"),
      n ? full.toFixed(2) + l(" 份"," units") : "—",
      n ? l("平均剩余 ","Mean left ") + Math.round(avg * 100) + "%" : l("暂无可用数据","No data"),avg);
    card.title = l("每个账号满额算 1 份，套餐容量可能不同，不能换算成 Token。","Each full account counts as one. Plans may differ in capacity.");
  }
  const last = tile(l("同套餐预计续航","Same-plan runtime"), valid ? "≈ " + hours(runtime) : "—",
    valid ? plan + " × " + similar.length + " · " + (partial || l("不含重置","no resets")) : l("等待消耗样本","Collecting samples"));
  last.title = valid && partial ? l("只按有样本的周期估算，另一周期可能更早耗尽。不包含重置。","One window only. The other may run out sooner. Excludes resets.") : l("按当前账号最近消耗速度，逐账号取两个周期中较短的可用时长后相加。不计未来重置。","Sum of the shorter remaining duration per account, at current rates, excluding future resets.");
  add(last,"em", valid ? (partial ? l("单周期","Partial") : l("当前速度","Current pace")) : l("估算","Estimate"));
  pool.replaceChildren(...parts);
  return n;
}
