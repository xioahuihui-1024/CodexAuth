import { showPlan } from "./quota-display.mjs";
import { menuOpen } from "./menus.mjs";
import { createAccountList, identityLabel, node, q, setText, t } from "../shared/ui.mjs";
import { createGauge, refreshPlan, schedulePlan } from "./planning.mjs";
import { els, state } from "./context.mjs";
import { createAccountQuotaDetails } from "./details.mjs";

export function toggleAccountDetails(accountId) {
  state.expandedAccountId = state.expandedAccountId === accountId ? null : accountId;
  if (state.snapshot) renderAccounts(state.snapshot);
}

function actionButton(action, className) {
  const button = node("button", className);
  button.type = "button";
  button.dataset.accountAction = action;
  return button;
}

let browserProfiles;
function linkedProfile(email){
  if(!email)return;
  if(!browserProfiles){
    browserProfiles = new Map();
    try {
      for(const p of JSON.parse(localStorage.getItem("capy.browser.v1") || "[]")){
        if(typeof p?.name==="string")browserProfiles.set(p.name.toLowerCase(),p);
      }
    } catch { /* Browser data is optional. */ }
  }
  return browserProfiles.get(email.toLowerCase());
}
window.addEventListener("storage",event=>{
  if(event.key==="capy.browser.v1" || event.key===null){
    browserProfiles=undefined;
    if(state.snapshot)renderAccounts(state.snapshot);
  }
});

function createCard(id) {
  const element = node("article", "account-card");
  element.dataset.accountId = id;
  const main = node("div", "account-main");
  const line = node("div", "account-name-line");
  const name = node("h3", "account-name");
  const pill = node("span", "active-pill");
  const plan = node("span", "tier-chip");
  const icon = node("span", "identity-icon");
  icon.setAttribute("aria-hidden","true");
  line.append(icon, name, plan);
  const meta = node("div", "account-meta");
  const identity = node("span");
  const switched = node("span");
  const expiry = node("span", "account-expiry");
  const card = actionButton("reset-credit", "credit-chip");
  meta.append(identity, card, expiry, switched);
  main.append(line, meta);
  const preview = createGauge(id, element, line);
  const actions = node("div", "account-actions");
  const toggle = actionButton("details", "account-expand-cue");
  const primary = actionButton("primary", "account-action primary");
  const more = actionButton("more", "account-action account-more");
  more.setAttribute("popovertarget", "accountMenu");
  actions.append(toggle, more);
  element.append(main, preview.element, actions);
  let details;

  function update(account) {
    const expanded = state.expandedAccountId === id;
    element.classList.toggle("expanded", expanded);
    setText(name, account.displayName);
    const profile = linkedProfile(account.email);
    const fullName = typeof profile?.fullName==="string" ? profile.fullName : "";
    const initials = fullName ? fullName.split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join("") : (account.email||account.displayName||"?").split("@")[0].slice(0,2);
    const image = profile?.avatar;
    if(typeof image==="string" && image.length<=16384 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image)){
      if(icon.firstChild?.src!==image){
        const img=node("img");
        img.alt="";
        img.onerror=()=>{icon.textContent=initials.toUpperCase();};
        img.src=image;
        icon.replaceChildren(img);
      }
    }else setText(icon,initials.toUpperCase());
    name.title = [fullName,account.displayName,account.email].filter(Boolean).join(" · ");
    setText(pill, t("当前"));
    if (account.isActive && !pill.parentNode) line.append(pill);
    if (!account.isActive) pill.remove();
    const label = identityLabel(account);
    showPlan(plan, account);
    setText(identity, account.displayName !== label ? label : "");
    identity.hidden = !identity.textContent;
    identity.title = identity.textContent;
    const subscription = q.subscriptionDisplay(account.subscription, Date.now(), true);
    const days = Math.ceil((Date.parse(account.subscription?.activeUntil)-Date.now())/86400000);
    const remaining = days>0 ? (document.documentElement.lang==="en" ? " · "+days+"d left" : " · 剩 "+days+" 天") : "";
    setText(expiry, subscription.label+remaining);
    expiry.title = subscription.title;
    expiry.classList.toggle("past", Date.parse(account.subscription?.activeUntil) <= Date.now());
    const quota = account.quotaSnapshot;
    const count = quota?.resetCredits?.availableCount;
    const usable = count > 0 && quota?.weekly?.usedPercent === 100 && !account.disabled && !account.needsReauth &&
      ["plus","business","team"].includes(String(quota.planType || account.planType).toLowerCase()) && quota.weekly.resetsAt > Date.now()/1000;
    setText(card, t("重置卡") + " " + (Number.isInteger(count) ? count : "—"));
    card.classList.toggle("ready", Boolean(usable));
    card.disabled = !usable && (Number.isInteger(count) || account.disabled || account.needsReauth);
    card.dataset.accountAction = usable ? "reset-credit" : "refresh";
    card.title = (Number.isInteger(count) ? q.resetCreditsLabel(quota.resetCredits) + " · " : "") + (usable ? t("使用重置卡") : count === 0 ? t("暂无可用重置卡") : count > 0 ? t("周额度用尽后可用") : t("未获取，点击刷新"));
    setText(switched, account.needsReauth ? t("需要重新登录")
      : account.onlineQuotaStatus?.error ? quota ? t("更新失败 · 显示缓存") : t("更新失败")
        : q.quotaFreshnessLabel(quota, { compact: true, inline: true }));
    switched.title = account.reauthReason || q.quotaFailureDetail(account.onlineQuotaStatus) || q.quotaFreshnessLabel(quota);
    preview.update(account);
    setText(toggle, expanded ? t("收起") : t("详情"));
    toggle.setAttribute("aria-label", t("{0}：{1}详情", account.displayName, expanded ? t("收起") : t("查看")));
    toggle.setAttribute("aria-expanded", String(expanded));
    if (expanded) toggle.setAttribute("aria-controls", "quota-details-" + id);
    else toggle.removeAttribute("aria-controls");
    if (account.disabled || account.needsReauth || !account.isActive) {
      if (!primary.hasAttribute("aria-busy")) setText(primary, account.disabled ? t("启用账号") : account.needsReauth ? t("重新登录") : t("切换"));
      if (!primary.parentNode) actions.prepend(primary);
    } else primary.remove();
    setText(more, t("更多"));
    more.setAttribute("aria-label", t("{0}：更多操作", account.displayName));
    if (expanded) {
      const next = createAccountQuotaDetails(account);
      const info = node("p","account-detail-status");
      info.textContent = [fullName,account.email,plan.textContent,remaining.replace(/^ · /,"")].filter(Boolean).join(" · ");
      next.prepend(info);
      if (details) {
        const check = details.querySelector("button");
        if (check?.disabled) next.querySelector("button")?.replaceWith(check);
        details.replaceWith(next);
      } else element.append(next);
      details = next;
    } else {
      details?.remove();
      details = null;
    }
  }
  return { element, update };
}

const updateList = createAccountList(els.accountList, createCard);

export function patchAccount({ id, patch }) {
  if (menuOpen(els.accountMenu)) {
    state.accountsRenderDeferred = true;
    const account = state.snapshot?.accounts.find(item => item.id === id);
    if (account) Object.assign(account, patch);
    return;
  }
  updateList.patch(id, patch);
  schedulePlan();
}

export function renderAccounts(snapshot) {
  // Background quota events must not dismiss a menu or drop keyboard focus.
  if (menuOpen(els.accountMenu)) {
    state.accountsRenderDeferred = true;
    return;
  }
  state.accountsRenderDeferred = false;
  const previousScrollTop = els.accountList.scrollTop;
  const focused = document.activeElement;
  const focusedAccount = focused?.closest(".account-card")?.dataset.accountId;
  const focusedAction = focused?.dataset.accountAction;

  els.accountList.querySelector(".empty-state")?.remove();
  updateList(snapshot.accounts);
  refreshPlan();
  if (state.expandedAccountId && !snapshot.accounts.some((account) => account.id === state.expandedAccountId)) {
    state.expandedAccountId = null;
  }
  if (!snapshot.accounts.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const title = document.createElement("p");
    title.textContent = t("还没有保存的账号");
    const add = document.createElement("button");
    add.className = "primary-btn";
    add.textContent = t("添加账号");
    add.addEventListener("click", () => els.addAccountDialog.showModal());
    empty.append(title, add);
    els.accountList.append(empty);
    return;
  }
  if (previousScrollTop > 0) els.accountList.scrollTop = previousScrollTop;
  if (focusedAccount && focusedAction && document.activeElement !== focused) {
    const card = [...els.accountList.children].find((item) => item.dataset.accountId === focusedAccount);
    card?.querySelector(`[data-account-action="${focusedAction}"]`)?.focus({ preventScroll: true });
  }
}
