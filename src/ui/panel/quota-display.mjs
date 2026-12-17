import { q, setText, t } from "../shared/ui.mjs";

export function showPlan(element, account) {
  const label = q.formatPlanType(account?.planType || account?.quotaSnapshot?.planType);
  const key = label.toLowerCase();
  element.dataset.plan = key;
  setText(element, ({ plus: "Plus", pro: "Pro", free: "Free", enterprise: "Enterprise", edu: "Edu", go: "Go" })[key] ?? label);
  element.title = element.textContent;
}

export function countdown(data, now) {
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

// Read saved percentage deltas, never infer plan capacity from token counts.
export function forecast(account, now, pace) {
  pace.title = "";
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
