import { createModelChecks } from "./workspace-checks.mjs";

const by = id => document.getElementById(id);
const english = localStorage.getItem("codexauth.language") === "en";
document.documentElement.lang = english ? "en" : "zh-CN";
const l = (zh,en) => english ? en : zh;
const strings = {
  vault:l("账号资料 · 密码与 2FA","Account · Password & 2FA"),external:l("用系统浏览器登录","Use default browser"),
  add:l("新建环境","New profile"), profiles:l("浏览器环境","Profiles"),
  alias:l("环境名称","Profile name"), cancel:l("取消","Cancel"), pause:l("全部休眠","Sleep all"),
  title:l("每个账号，一个独立环境","A separate space for each account"),
  detail:l("为自己的账号创建环境，在网页上完成首次登录。下次直接点击环境名称，继续使用仍然有效的登录状态。","Create a profile for your own account and sign in on the website. Select it again to reuse a valid session."),
  tip:l("登录后点击「添加到 CapySwitch」，在右侧官方页面确认授权。","Select Add to CapySwitch after signing in and confirm on the official page."),
  authorize:l("添加到 CapySwitch","Add to CapySwitch"),verify:l("官方浏览器授权","Browser authorization"),
  stop:l("取消授权","Cancel authorization"),batch:l("批量导入账号","Import accounts"),
  recipeDetail:l("粘贴账号，每行一个：email----password----totp_secret。已在 CapySwitch 中保存的账号只登录专属环境，不重复授权或切换登录；新账号会配置并通过官网 OAuth 加密导入。开始执行时，密码和 TOTP 密钥会加密保存到本机，可在下方「已保存的登录凭据」中查看。","Paste accounts, one per line: email----password----totp_secret. Accounts already saved in CapySwitch only sign into their dedicated profile, without reauthorizing or switching the active login. New accounts are configured and imported through official OAuth. When a run starts, passwords and TOTP secrets are saved encrypted on this device and can be viewed under Saved sign-in credentials below."),
  recipeNote:l("每个账号会自动分配并保留一个专属浏览器环境（按邮箱命名），可在左侧重新打开，也可删除环境及网页数据。依次完成：密码 + TOTP 登录 → 开启设备代码登录 → 检查年龄与邮箱更换资格 → 官方授权导入。年龄验证若可用，需要本人完成；出现人机验证时请直接在右侧页面完成，脚本不会绕过。推理级别与 Persistent 模式是 Codex 桌面端全局设置，只需设置一次。","Each account gets its own saved browser profile, named by email. Reopen it from the left, or delete the profile together with its browsing data. Runs: password + TOTP sign-in → enable device code sign-in → check age and email-change eligibility → official authorization import. Age verification, when offered, must be completed by you. Complete any human verification directly on the right; the recipe does not bypass it. Reasoning levels and Persistent mode are global Codex desktop settings, applied once."),
  recipeRun:l("开始执行","Start"), recipeReport:l("执行结果","Results"), recipeDone:l("完成","Done"), recipeStop:l("停止自动任务","Stop automation"),
  savedCredentials:l("已保存的登录凭据","Saved sign-in credentials"),
  savedCredentialsNote:l("密码和 TOTP 密钥只保存在本机加密凭据库中（Windows DPAPI），不会写入公开仓库或日志。","Passwords and TOTP secrets are kept only in the encrypted local credential store (Windows DPAPI), not in public repositories or logs."),
  noSavedCredentials:l("还没有保存的登录凭据。开始一次批量导入后会在这里出现。","No saved sign-in credentials yet. They appear here after a batch import starts."),
  limit:l("最多保留两个网页。较早的页面会关闭，请先保存草稿。","Only two pages stay open. Save drafts before switching."),
  zoom:l("网页缩放","Page zoom"), downloads:l("下载记录","Downloads"),
  "print-page":l("打印网页","Print page"), "stop-loading":l("停止加载","Stop loading"),
  back:l("后退","Back"), forward:l("前进","Forward"), reload:l("刷新","Reload"), home:l("主页","Home"),
};
for(const el of document.querySelectorAll("[data-t]")) el.textContent = strings[el.dataset.t];
by("find").placeholder=l("搜索环境","Search profiles");
by("find").setAttribute("aria-label",by("find").placeholder);
const key = "capy.browser.v1";
let profiles = [];
try {
  const saved = JSON.parse(localStorage.getItem(key) || "[]");
  profiles = saved.filter(p => p && typeof p.name === "string" && typeof p.id === "string");
} catch { by("notice").textContent=l("环境列表读取失败","Cannot read profile list"); }
let active = {live:[]}, editing, archived=false, busy=false, resizePending=false;
let pending;
let recipeBusy=false, recipeStarting=false, recipePolling=false, recipeTimer=0, recipeStopPending=false, recipeState=null;
let recent=localStorage.getItem("capy.browser.last");

function save(next) {
  try { localStorage.setItem(key,JSON.stringify(next)); profiles=next; return true; }
  catch { by("notice").textContent=l("无法保存环境","Could not save profile"); return false; }
}
function reloadProfilesFromStorage() {
  try {
    const saved=JSON.parse(localStorage.getItem(key) || "[]");
    profiles=saved.filter(p=>p && typeof p.name==="string" && typeof p.id==="string");
  } catch { /* Keep the current list if storage is unavailable. */ }
}
function button(label, cls, fn) {
  const b=document.createElement("button");
  b.type="button";
  b.className=cls;
  b.textContent=label;
  b.onclick=fn;
  return b;
}
const validAvatar=value=>typeof value==="string" && value.length<=16384 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value);
let summaries=new Map();
async function refreshSummaries(){
  try {
    const accounts=await invoke("profile-summary");
    if(!Array.isArray(accounts))return;
    const next=new Map();
    for(const a of accounts){
      const email=a.email?.toLowerCase();
      if(!email)continue;
      next.set(email,next.has(email)?null:a);
    }
    summaries=next;
    renderList();
  } catch { /* A standalone browser profile needs no saved Codex login. */ }
}
function savedName(p){
  const label=summaries.get(p.name.toLowerCase())?.displayName;
  return label && label !== p.name ? label : "";
}
function describeProfile(p){
  const a=summaries.get(p.name.toLowerCase());
  if(!a)return "";
  const days=Math.ceil((Date.parse(a.until)-Date.now())/86400000);
  const expiry=!Number.isFinite(days)?l("到期未知","Expiry unknown"):days<=0?l("到期待核实","Check expiry"):l("剩 "+days+" 天",days+"d left");
  return [a.plan?.toUpperCase()||l("套餐未知","Unknown plan"),a.disabled?l("已禁用","Disabled"):a.reauth?l("需重登","Sign in"):expiry].join(" · ");
}
function syncIdentity(id,value){
  const p=profiles.find(item=>item.id===id);
  if(!p || typeof value?.email!=="string" || value.email.toLowerCase()!==p.name.toLowerCase())return;
  const fullName=typeof value.name==="string"?value.name.trim().slice(0,80):"";
  const avatar=validAvatar(value.avatar)?value.avatar:null;
  if(p.fullName===fullName && p.avatar===avatar)return;
  if(save(profiles.map(item=>item===p?{...p,fullName,avatar}:item)))renderList();
}
function cacheAvatar(id,avatar){
  if(!validAvatar(avatar))return;
  const profile=profiles.find(p=>p.id===id);
  if(!profile || profile.avatar===avatar)return;
  if(save(profiles.map(p=>p.id===id?{...p,avatar}:p)))renderList();
}
by("limitHint").textContent=l("最多保留两个网页","Two pages max");
by("limitHint").title=strings.limit;
by("limitHint").setAttribute("aria-label",strings.limit);
by("noProfiles").textContent=l("没有匹配的环境","No matching profiles");
function renderList() {
  const list=by("list"), scroll=list.scrollTop;
  list.replaceChildren();
  const query=by("find").value.toLowerCase().trim();
  const rows=profiles.filter(p=>!!p.archived===archived && [p.name,savedName(p),p.fullName,describeProfile(p)].join(" ").toLowerCase().includes(query));
  const directory=profiles.filter(p=>!p.archived).length>=5 && !archived;
  const aliases=new Map();
  for(const p of rows){
    const local=p.name.split("@")[0].toLowerCase();
    aliases.set(local,(aliases.get(local)||0)+1);
  }
  by("directory").hidden=!directory;
  document.querySelector(".intro").hidden=directory;
  by("directoryTitle").textContent=l("打开环境","Open a profile");
  by("directoryCount").textContent=String(rows.length);
  by("noProfiles").hidden=rows.length>0;
  const grid=by("profileGrid");
  const gridScroll=grid.scrollTop;
  grid.replaceChildren();
  by("count").textContent=rows.length;
  by("archives").textContent=archived?l("返回环境","Back to profiles"):l("已归档","Archived")+"  "+profiles.filter(p=>p.archived).length;
  by("archives").hidden=!profiles.some(p=>p.archived) && !archived;
  for(const p of rows){
    const current=p.id===active.id;
    const row=document.createElement("div");
    row.className="entry"+(current?" active":"");
    const open=button("","select",()=>archived ? archive(p,false) : command("open",p.id));
    open.setAttribute("aria-pressed",String(current));
    const icon=document.createElement("span"), desc=document.createElement("div");
    icon.className="avatar";
    const local=p.name.split("@")[0];
    const initials=p.fullName?p.fullName.split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase():local.match(/\d{2}$/)?.[0] || Array.from(local).slice(0,2).join("").toUpperCase();
    let hash=0;
    for(const c of p.id) hash=(Math.imul(31,hash)+c.charCodeAt(0))>>>0;
    icon.style.setProperty("--hue",String(hash%360));
    icon.textContent=initials;
    if(validAvatar(p.avatar)){
      const avatar=document.createElement("img");
      avatar.alt="";
      avatar.draggable=false;
      avatar.onerror=()=>{icon.textContent=initials;};
      avatar.src=p.avatar;
      icon.replaceChildren(avatar);
    }
    desc.className="desc";
    const name=document.createElement("b"), state=document.createElement("small");
    name.textContent=savedName(p) || (directory && local && aliases.get(local.toLowerCase())===1 ? local : p.name);
    name.title=p.name;
    state.textContent=archived?l("点击恢复","Restore"):current?l("正在查看","Viewing"):active.live.includes(p.id)?l("后台打开","In background"):p.id===recent?l("最近使用","Recent"):l("未打开","Closed");
    const summary=describeProfile(p);
    if(summary && !archived){
      state.textContent=summary;
      state.className="profile-summary";
    }
    row.classList.toggle("live",active.live.includes(p.id));
    row.classList.toggle("recent",!archived && p.id===recent);
    open.title=[p.fullName,p.name,state.textContent].filter(Boolean).join(" · ");
    open.setAttribute("aria-label",open.title);
    if(directory){
      const tile=button("","profile-tile",()=>command("open",p.id));
      tile.title=open.title;
      tile.setAttribute("aria-label",open.title);
      const info=document.createElement("span");
      const title=document.createElement("b"), detail=document.createElement("small");
      const at=p.name.lastIndexOf("@");
      title.textContent=savedName(p) || (at>0?p.name.slice(0,at):p.name);
      detail.textContent=summary || (at>0?p.name.slice(at):state.textContent);
      info.append(title,detail);
      tile.append(icon.cloneNode(true),info);
      if(p.id===recent){
        tile.classList.add("recent");
        const tag=document.createElement("em");
        tag.textContent=l("最近","Recent");
        tile.append(tag);
        grid.prepend(tile);
      }else grid.append(tile);
    }
    desc.append(name,state);
    open.append(icon,desc);
    row.append(open);
    if (!archived) {
      const edit=button("⋯","edit",()=>editor(p));
      edit.title=l("重命名或归档","Rename or archive");
      edit.setAttribute("aria-label",edit.title+" "+p.name);
      row.append(edit);
    }
    list.append(row);
  }
  grid.scrollTop=gridScroll;
  list.scrollTop=scroll;
  const last=profiles.find(p=>p.id===recent && !p.archived);
  by("resume").textContent=last?l("打开 ","Open ")+last.name:strings.add;
  by("resume").onclick=()=>last?command("open",last.id):editor();
}
function archive(profile,value){
  if (active.live.includes(profile.id)) {
    by("notice").textContent=l("请先点击全部休眠，再归档。归档保留网页数据。","Sleep all before archiving. Website data is kept.");
    return;
  }
  if (!save(profiles.map(p=>p.id===profile.id?{...p,archived:value}:p))) return;
  by("editor").hidden=true;
  archived=false;
  by("find").value="";
  by("notice").textContent="";
  renderList();
}
function deleteProfileControl(profile){
  const original=l("删除环境及网页数据","Delete profile and browsing data");
  let armed=false, timer=0;
  const deleteButton=button(original,"danger",async()=>{
    if(busy||recipeBusy||authorizing)return;
    if(active.live.includes(profile.id)){
      by("notice").textContent=l("请先点击全部休眠，再删除。","Sleep all before deleting.");
      return;
    }
    if(!armed){
      armed=true;
      deleteButton.textContent=l("再点一次确认删除","Click again to delete");
      deleteButton.classList.add("armed");
      timer=setTimeout(()=>{armed=false;deleteButton.textContent=original;deleteButton.classList.remove("armed");},5000);
      return;
    }
    clearTimeout(timer);
    armed=false;
    deleteButton.disabled=true;
    try{await invoke("delete",profile.id);}
    catch(error){
      deleteButton.disabled=false;
      deleteButton.textContent=original;
      deleteButton.classList.remove("armed");
      by("notice").textContent=typeof error==="string"?error:(error&&error.message)||l("无法删除环境，请稍后重试。","Could not delete the profile. Try again later.");
      return;
    }
    if(!save(profiles.filter(p=>p.id!==profile.id))){
      by("notice").textContent=l("网页数据已删除，但无法更新环境列表。","Browsing data was deleted, but the profile list could not be updated.");
      return;
    }
    if(recent===profile.id){
      recent=null;
      try{localStorage.removeItem("capy.browser.last");}catch{}
    }
    by("editor").hidden=true;
    by("notice").textContent=l("已删除环境及网页数据。","Profile and browsing data deleted.");
    if(active.id===profile.id){
      active={live:[]};
      renderState(active);
    }
    renderList();
  });
  deleteButton.id="delete";
  return deleteButton;
}
function editor(profile) {
  editing=profile;
  by("notice").textContent="";
  by("editor").hidden=false;
  by("alias").value=profile?.name||"";
  by("alias").placeholder=l("例如，个人开发","e.g. Personal");
  by("alias").focus();
  by("save").textContent=profile?l("保存","Save"):l("创建并打开","Open");
  by("archive")?.remove();
  by("delete")?.remove();
  if(profile) {
    const a=button(l("归档并保留网页数据","Archive and keep data"),"",()=>archive(profile,true));
    a.id="archive";
    by("editor").append(a);
    by("editor").append(deleteProfileControl(profile));
  }
}
by("alias").onpaste=e=>{
  if(/----|[|\t\n]/.test(e.clipboardData.getData("text/plain"))) {
    e.preventDefault();
    by("notice").textContent=l("只填写环境名称。","Enter only the profile name.");
  }
};
by("editor").onsubmit=e=>{
  e.preventDefault();
  if(busy) return;
  const name=by("alias").value.trim();
  if (!name || name.includes("----") || profiles.some(p=>p.id!==editing?.id && p.name.toLowerCase()===name.toLowerCase())) {
    by("notice").textContent=l("请填写唯一的简称，不要粘贴密码。","Use a unique label, never a password.");
    return;
  }
  const id=editing?.id || crypto.randomUUID();
  const next=editing?profiles.map(p=>p.id===id?{...p,name}:p):[{name,id},...profiles];
  if (!save(next)) return;
  by("editor").hidden=true;
  archived=false;
  by("find").value="";
  by("notice").textContent="";
  renderList();
  if (!editing) command("open",id);
  else renderState(active);
};
function renderState(data){
  if(recipeBusy || modelChecks.open) return;
  const changed=active.id!==data.id || active.live.join()!==data.live.join();
  active=data;
  if(changed) renderList();
  by("live").textContent=l("已打开 ","Open ")+data.live.length+" / 2";
  by("welcome").hidden=!!data.id;
  by("authorize").disabled=!!data.loading || !data.id || !["chatgpt.com","auth.openai.com"].includes(data.host) || !!authorizing;
  by("authorize").hidden=!!authorizing;
  by("batch").disabled=!!authorizing;
  by("pause").hidden=!!authorizing;
  by("address").classList.toggle("ready",!!data.host && !data.loading);
  by("current").textContent=profiles.find(p=>p.id===data.id)?.name||"";
  by("url").title=(data.host || (data.id?l("正在加载…","Loading…"):"ChatGPT"))+(data.blocked?l(" · 外链或弹窗已拦截"," · Link or popup blocked"):"");
  if(document.activeElement!==by("url")) by("url").value=data.address || "";
  by("url").disabled=!data.id || authorizing;
  for(const key of ["back","forward","reload","home","pause","stop-loading","downloads","zoom","print-page"])
    by(key).disabled=!data.id || data[key]===false || (!!authorizing && key!=="reload");
  by("reload").hidden=!!data.loading && !authorizing;
  by("stop-loading").hidden=!data.loading || !!authorizing;
  by("print-page").disabled ||= !data.host || !!data.loading;
  const zoom=by("zoom");
  const percent=String(data.zoom ?? 100);
  if (zoom.value!==percent) {
    zoom.querySelector("[data-current]")?.remove();
    if (![...zoom.options].some(option=>option.value===percent)) {
      const option=new Option(percent+"%",percent);
      option.dataset.current="";
      option.disabled=true;
      const next=[...zoom.options].find(item=>Number(item.value)>Number(percent));
      zoom.insertBefore(option,next ?? null);
    }
    zoom.value=percent;
  }
}
let authorizing=false, polling=false, stopping=false, authAttempt=0;
const invoke=(...args)=>window.__TAURI_INTERNALS__.invoke("bridge",{op:"workspace:action",args});
function lockAuth(value){
  authAttempt++;
  authorizing=value;
  by("verification").hidden=!value;
  by("externalLogin").disabled=true;
  by("externalMsg").textContent="";
  for(const id of ["list","add","editor","archives","find","batch"]) by(id).inert=value;
  renderState(active);
}
async function stopAuth(message){
  if(stopping || !authorizing) return;
  stopping=true;
  try {
    const end=await invoke("cancel-auth",active.id);
    if(end.state==="done") message=l("账号已保存，当前 Codex 登录未改变。","Saved. Active Codex account unchanged.");
  } catch { /* A closed or detached view already released its request. */ }
  by("notice").textContent=message;
  lockAuth(false);
  stopping=false;
}
async function pollAuth(){
  if(!authorizing || polling || stopping) return;
  polling=true;
  const attempt=authAttempt;
  try {
    const result=await invoke("auth-status",active.id);
    if(attempt!==authAttempt) return;
    if(!authorizing || stopping) return;
    if(result.state==="waiting"){
      if(!by("externalLogin").hasAttribute("aria-busy"))by("externalLogin").disabled=false;
      const time=Number.isInteger(result.seconds)?l(" 剩余 "+result.seconds+" 秒"," "+result.seconds+"s left"):"";
      by("progress").textContent=l("请在右侧手动完成手机号验证（如有）并确认授权。","Complete any phone verification and confirm on the right.")+time;
    }else if(result.state==="done"){
      await stopAuth(l("账号已保存，当前 Codex 登录未改变。","Saved. Active Codex account unchanged."));
    }else if(result.state==="expired"){
      await stopAuth(l("本次授权已超时。页面已保留，完成绑定后请重新点击「添加到 CapySwitch」。","Authorization expired. Finish linking on this page, then select Add to CapySwitch again."));
    }else if(result.state==="cancelled" || result.state==="error"){
      await stopAuth(result.state==="cancelled"?l("授权已取消，页面已保留。","Authorization cancelled. Page kept open."):l("官方登录未完成。页面已保留，完成验证后可重新发起授权。","Sign-in did not complete. Finish verification on this page and try again."));
    }else if(result.state!=="starting"){
      throw Error("Unknown authorization status");
    }
  }catch{
    if(attempt===authAttempt && authorizing && !stopping)
      by("progress").textContent=l("暂时无法读取授权状态，正在重试。请保留右侧页面。","Retrying authorization status. Keep the page open.");
  }
  finally {polling=false;}
}
function externalLogin(button, output, request){
  button.onclick=async()=>{
    const id=request();
    if(!id || button.disabled)return;
    button.disabled=true;
    button.setAttribute("aria-busy","true");
    output.textContent=l("正在打开系统浏览器…","Opening browser…");
    try{
      await invoke("external-login",id);
      if(request()===id)output.textContent=l("请在系统浏览器核对邮箱并完成登录。此窗口保持打开。","Confirm the email and sign in in your browser. Keep this window open.");
    }catch{
      if(request()===id)output.textContent=l("无法打开，请检查默认浏览器或重新发起授权。","Check your default browser or restart authorization.");
    }finally{
      button.removeAttribute("aria-busy");
      button.disabled=!request();
    }
  };
}
externalLogin(by("externalLogin"),by("externalMsg"),()=>authorizing&&!stopping?active.id:null);
externalLogin(by("externalManual"),by("manualMsg"),()=>recipeBusy&&!recipeStopPending?recipeState?.manualAuthorization:null);
by("authorize").onclick=async()=>{
  if(authorizing || !active.id || busy) return;
  by("notice").textContent="";
  by("editor").hidden=true;
  by("progress").textContent=l("正在打开官方授权页…","Opening official authorization…");
  lockAuth(true);
  try {
    await invoke("authorize",active.id);
    await pollAuth();
  } catch {
    await stopAuth(l("无法开始授权。请检查是否已有登录任务，或返回 ChatGPT 后重试。","Cannot start. Check for a pending login or return to ChatGPT."));
  }
};
by("stop").onclick=()=>stopAuth(l("已取消授权","Authorization cancelled"));
document.addEventListener("visibilitychange",()=>{if(!document.hidden)pollAuth();});

const pageCommands = ["zoom","stop-loading","downloads","print-page"];
async function command(op,...args) {
  if(recipeBusy || modelChecks.open) return;
  if(authorizing && !["resize","status","reload"].includes(op)) return;
  if(busy){
    if(op==="resize") resizePending=true;
    if (["open","pause","navigate"].includes(op)) pending={args:[op,...args]};
    else if (!pending && pageCommands.includes(op)) pending={args:[op,...args], profile:active.id};
    return;
  }
  busy=true;
  if(op==="open") by("notice").textContent=l("正在打开环境…","Opening profile…");
  try {
    const data=await invoke(op,...args);
    if(op==="open") {
      by("notice").textContent="";
      recent=data.id;
      try { localStorage.setItem("capy.browser.last",recent); } catch { /* Optional shortcut */ }
    }
    renderState(data);
    if(op==="status" && data.id && data.host==="chatgpt.com" && !data.loading && !data.authorizing){
      invoke("profile-avatar",data.id).then(value=>syncIdentity(data.id,value)).catch(()=>{});
    }
    if(data.authorizing && !authorizing && !stopping) lockAuth(true);
    if(authorizing) await pollAuth();
  } catch {
    by("notice").textContent=op==="navigate"?
      l("无法打开此网址。请输入使用 HTTPS 的网站地址。","Enter a valid HTTPS website address."):
      l("操作失败，请重试或检查 WebView2 运行时。","Try again or check the WebView2 runtime.");
  } finally {
    busy=false;
    const next=pending;
    pending=null;
    if(next && (!next.profile || next.profile===active.id)) command(...next.args);
    else if(resizePending){resizePending=false;command("resize");}
  }
}
const address=by("url");
address.placeholder=l("输入网站地址","Enter a website address");
address.setAttribute("aria-label",address.placeholder);
address.onfocus=()=>address.select();
address.onblur=()=>{address.value=active.address || "";};
by("address").onsubmit=e=>{
  e.preventDefault();
  const input=address.value.trim();
  if(!input || address.disabled) return;
  const url=/^[a-z][a-z0-9+.-]*:/i.test(input)?input:"https://"+input;
  address.blur();
  by("notice").textContent="";
  command("navigate",url);
};
for(const b of document.querySelectorAll("[data-action]")){
  b.title=strings[b.id]; b.setAttribute("aria-label",strings[b.id]);
  b.onclick=()=>command(b.id);
}
const zoom=by("zoom");
zoom.title=strings.zoom;
zoom.setAttribute("aria-label",strings.zoom);
zoom.onchange=()=>command("zoom",Number(zoom.value));
by("add").onclick=()=>editor();
by("cancel").onclick=()=>{by("editor").hidden=true;by("notice").textContent="";};
by("find").oninput=()=>{renderList();by("list").scrollTop=by("profileGrid").scrollTop=0;};
by("find").onkeydown=event=>{
  if(event.key==="Enter" && by("list").childElementCount===1)by("list").querySelector(".select")?.click();
};
by("archives").onclick=()=>{archived=!archived; by("find").value=""; by("editor").hidden=true; renderList();};
const recipeLockIds=["list","archives","find","add","batch","vault","authorize","address","pause","home","back","forward","reload"];
function setRecipeModalLock(locked){
  for(const id of recipeLockIds) by(id).inert=locked;
  by("editor").inert=locked;
}
const modelChecks=createModelChecks({
  invoke, l,
  profiles:()=>profiles.filter(profile=>!profile.archived).map(profile=>({...profile,savedName:savedName(profile)})),
  canOpen:()=>!busy && !recipeBusy && !recipeStarting && !authorizing && by("recipePage").hidden,
  async cover(){
    busy=true;
    try { await invoke("check-panel",true); }
    finally { busy=false; }
    setRecipeModalLock(true);
    by("welcome").hidden=true;
  },
  async uncover(){
    await invoke("check-panel",false);
    setRecipeModalLock(false);
  },
  closed:()=>{renderState(active);command("status");},
});
function recipeError(error){
  return typeof error==="string"?error:(error&&error.message)||l("无法开始自动任务。","Could not start automation.");
}
function recipeLineCount(raw){
  return raw.split(/\r?\n/).filter(line=>line.trim()).length;
}
function recipeProfilePlan(raw){
  const previous=profiles;
  const byEmail=new Map();
  for(const profile of profiles){
    const key=profile.name.trim().toLowerCase();
    if(!byEmail.has(key)) byEmail.set(key,profile);
  }
  const added=[], touched=new Set(), mapping=[];
  for(const line of raw.split(/\r?\n/)){
    if(!line.trim()) continue;
    const email=line.split("----")[0].trim().toLowerCase();
    let profile=byEmail.get(email);
    if(!profile){
      profile={id:crypto.randomUUID(),name:email};
      byEmail.set(email,profile);
      added.push(profile);
    }
    touched.add(email);
    mapping.push({email,id:profile.id});
  }
  const next=[...added,...profiles.map(profile=>touched.has(profile.name.trim().toLowerCase())?{...profile,archived:false}:profile)];
  return {previous,next,mapping};
}
let vaultRevision=0;
const vaultSearch=by("vaultSearch");
vaultSearch.placeholder=l("搜索邮箱","Search email");
vaultSearch.setAttribute("aria-label",vaultSearch.placeholder);
function filterVault(){
  const query=vaultSearch.value.trim().toLowerCase();
  const entries=by("credentialList").querySelectorAll(".credential-entry");
  let count=0;
  for(const entry of entries){
    entry.hidden=!entry.querySelector("summary").textContent.toLowerCase().includes(query);
    if(entry.hidden)entry.open=false;
    else count++;
  }
  by("vaultEmpty").hidden=!entries.length || count>0;
  by("vaultEmpty").textContent=l("没有匹配的已保存凭据。仅通过官方授权添加的账号不会自动保存密码。","No matching saved login. Browser authorization alone does not save a password.");
}
vaultSearch.oninput=filterVault;
function clearVault(){
  vaultRevision++;
  by("credentialPanel").open=false;
  by("credentialList").replaceChildren();
  vaultSearch.value="";
  by("vaultEmpty").hidden=true;
}
async function loadSavedCredentials(){
  const revision=++vaultRevision;
  const host=by("credentialList");
  const data=await invoke("credentials-list");
  if(revision!==vaultRevision || !by("credentialPanel").open)return;
  host.replaceChildren();
  const rows=Array.isArray(data.credentials)?data.credentials:[];
  if(!rows.length){
    const empty=document.createElement("p");
    empty.className="credential-empty";
    empty.textContent=strings.noSavedCredentials;
    host.append(empty);
    return;
  }
  for(const row of rows){
    const entry=document.createElement("details");
    entry.className="credential-entry";
    const summary=document.createElement("summary");
    const profile=profiles.find(p=>p.name.toLowerCase()===row.email?.toLowerCase());
    summary.textContent=[row.email,profile?.fullName,profile && describeProfile(profile)].filter(Boolean).join(" · ");
    entry.append(summary);
    const reveal=document.createElement("details");
    const revealLabel=document.createElement("summary");
    revealLabel.textContent=l("显示密码和密钥","Reveal password and secret");
    reveal.append(revealLabel);
    entry.append(reveal);
    entry.addEventListener("toggle",()=>{if(!entry.open)reveal.open=false;});
    for(const [label,value] of [[l("密码","Password"),row.password],[l("TOTP 密钥","TOTP secret"),row.totpSecret]]){
      const line=document.createElement("p");
      const name=document.createElement("b");
      name.textContent=label+"：";
      const code=document.createElement("code");
      code.textContent=value||l("未保存","Not saved");
      line.append(name,code);
      reveal.append(line);
    }
    if(row.totpSecret){
      const otp=document.createElement("output");
      otp.className="current-otp";
      summary.after(otp);
      let timer, generation=0;
      async function refresh(){
        clearTimeout(timer);
        const gen=++generation;
        otp.textContent="";
        if(!entry.open || !entry.isConnected || document.hidden)return;
        try{
          const result=await invoke("credential-code",row.email);
          if(gen!==generation || !entry.open || !entry.isConnected)return;
          if(!result?.code)throw Error();
          const end=Date.now()+result.remaining*1000;
          function tick(){
            if(!entry.isConnected || !entry.open || document.hidden){otp.textContent="";return;}
            const left=Math.ceil((end-Date.now())/1000);
            if(left<=0){refresh();return;}
            otp.textContent="2FA   "+result.code+"   ·   "+left+"s";
            timer=setTimeout(tick,500);
          }
          tick();
        }catch{otp.textContent=l("验证码不可用","Code unavailable");}
      }
      entry.addEventListener("toggle",refresh);
      entry.refreshCode=refresh;
    }
    host.append(entry);
  }
  filterVault();
}
by("credentialPanel").addEventListener("toggle",()=>{
  if(!by("credentialPanel").open){clearVault();return;}
  loadSavedCredentials().catch(()=>{
    by("credentialList").textContent=l("无法读取本机登录凭据。","Could not read saved sign-in credentials.");
  });
});
function updateRecipeInputHint(){
  const count=recipeLineCount(by("recipeInput").value);
  by("recipeHint").textContent=count?l(`已输入 ${count} 行；开始时会检查格式。`,`${count} line(s) entered; the format is checked when you start.`):"";
}
by("recipeInput").oninput=updateRecipeInputHint;
async function openRecipeSetup(vaultOnly=false){
  if(busy||recipeBusy||recipeStarting||authorizing||modelChecks.open)return;
  if(active.id){
    try{await invoke("cover");}
    catch{by("notice").textContent=l("请稍后重试。","Try again later.");return;}
  }
  by("recipePage").hidden=false;
  by("recipeSetup").hidden=false;
  by("recipeReport").hidden=true;
  by("welcome").hidden=true;
  by("notice").textContent="";
  by("recipeInput").value="";
  by("recipeHint").textContent="";
  by("recipeSetup").classList.toggle("vault-only",vaultOnly);
  by("recipeDismiss").textContent=vaultOnly?l("返回","Back"):strings.cancel;
  by("credentialPanel").open=vaultOnly;
  by("recipeRun").disabled=false;
  by("recipeReportMessage").textContent="";
  by("recipeDesktop").textContent="";
  by("recipeResults").replaceChildren();
  setRecipeModalLock(true);
  (vaultOnly?vaultSearch:by("recipeInput")).focus();
}
function closeRecipeSetup(){
  if(recipeBusy||recipeStarting)return;
  setRecipeModalLock(false);
  by("recipePage").hidden=true;
  by("recipeReport").hidden=true;
  by("recipeSetup").hidden=false;
  clearVault();
  by("recipeHint").textContent="";
  if(active.id) invoke("uncover").catch(()=>{});
  by("welcome").hidden=!!active.id;
}
by("batch").onclick=()=>openRecipeSetup();
by("vault").onclick=async()=>{
  await openRecipeSetup(true);
  const p=profiles.find(item=>item.id===active.id);
  if(p?.name.includes("@") && by("credentialPanel").open){
    vaultSearch.value=p.name;
    filterVault();
  }
};
document.addEventListener("visibilitychange",()=>{
  for(const entry of by("credentialList").querySelectorAll("details[open]"))entry.refreshCode?.();
  if(!document.hidden)refreshSummaries();
});
refreshSummaries();
setInterval(()=>{if(!document.hidden && !recipeBusy)refreshSummaries();},60000);
by("recipeDismiss").onclick=closeRecipeSetup;
by("recipeRun").onclick=async()=>{
  if(recipeStarting||recipeBusy||busy)return;
  const raw=by("recipeInput").value;
  if(!raw.trim()){
    by("recipeHint").textContent=l("请先粘贴账号。","Paste at least one account first.");
    return;
  }
  clearVault();
  recipeStarting=true;
  by("recipeRun").disabled=true;
  by("recipeHint").textContent=l("正在校验并准备自动任务…","Checking and preparing the automation…");
  const plan=recipeProfilePlan(raw);
  if(!save(plan.next)){
    recipeStarting=false;
    by("recipeRun").disabled=false;
    by("recipeHint").textContent=l("无法保存浏览器环境列表，请检查本机存储。","Could not save the browser profile list.");
    return;
  }
  let state;
  try{
    state=await invoke("recipe-start",raw,plan.mapping);
  }catch(error){
    save(plan.previous);
    recipeStarting=false;
    by("recipeRun").disabled=false;
    by("recipeHint").textContent=recipeError(error);
    return;
  }
  recipeStarting=false;
  recipeBusy=true;
  recipeState=state;
  by("recipeInput").value="";
  by("find").value="";
  archived=false;
  renderList();
  by("notice").textContent="";
  by("recipePage").hidden=true;
  by("recipeReport").hidden=true;
  by("recipeSetup").hidden=false;
  by("recipeStatus").hidden=false;
  by("recipeStop").disabled=false;
  by("recipeSummary").textContent="";
  by("recipeProgress").textContent="";
  document.body.classList.add("recipe-running");
  renderRecipeState(state);
  scheduleRecipePoll(100);
};
by("phoneContinue").textContent=l("继续登录","Continue sign-in");
by("phoneRetry").textContent=l("重新检查","Check again");
let choosing=false;
for(const [id,choice] of [["phoneSkip","skip"],["phoneContinue","continue"],["phoneRetry","retry"]]){
  by(id).onclick=async()=>{
    const request=recipeState?.phoneChoice;
    if(!recipeBusy || !request || choosing || recipeStopPending)return;
    choosing=true;
    by("phoneChoice").inert=true;
    try{
      await invoke("phone-choice",request.id,choice);
      by("phoneChoice").hidden=true;
    }catch{
      by("recipeProgress").textContent=l("选择未送达，请重试","Could not submit choice. Try again.");
    }finally{
      choosing=false;
      by("phoneChoice").inert=false;
      scheduleRecipePoll(50);
    }
  };
}
const reopenTip=l("还在聊天首页？点上方按钮。","Use this if you still see ChatGPT home. Do not reopen while entering a code.");
by("reopenAuth").textContent=l("重新打开 Codex 登录页","Reopen Codex sign-in");
by("reopenAuth").onclick=async()=>{
  const id=recipeState?.manualAuthorization;
  if(!id || !recipeBusy || recipeStopPending || by("reopenAuth").disabled)return;
  by("reopenAuth").disabled=true;
  try{
    await invoke("recipe-reopen",id);
    by("reopenHint").textContent=l("正在重新打开官方登录页…","Reopening official sign-in…");
  }catch{
    by("reopenHint").textContent=l("未能重新打开，请检查授权是否已结束。","Could not reopen. Check whether the request ended.");
  }finally{
    setTimeout(()=>{
      by("reopenAuth").disabled=false;
      by("reopenHint").textContent=reopenTip;
    },3000);
  }
};
function renderRecipeState(state){
  if(by("manualAuth").hidden && state.manualAuthorization){
    by("manualMsg").textContent="";
    by("externalManual").disabled=false;
  }
  by("manualAuth").hidden=!state.manualAuthorization || recipeStopPending;
  if(!by("reopenAuth").disabled)by("reopenHint").textContent=reopenTip;
  cacheAvatar(state.profileId,state.avatar);
  const prompt=state.phoneChoice;
  by("phoneChoice").hidden=!prompt || choosing || recipeStopPending;
  if(prompt)by("phoneSkip").textContent=l(`跳过（${prompt.seconds} 秒）`,`Skip (${prompt.seconds}s)`);
  const cur=state.current||{};
  const code=state.totp&&state.totp.code?l(`\n2FA 验证码：${state.totp.code}（约 ${state.totp.remaining} 秒后刷新）`,`\n2FA code: ${state.totp.code} (refreshes in about ${state.totp.remaining}s)`):"";
  by("recipeProgress").textContent=(cur.email||l("正在准备自动任务…","Preparing automation…"))+"\n"+(cur.message||state.message||"")+code;
  by("recipeSummary").textContent=l("进度 {0} / {1} · 成功 {2} · 失败 {3}", "Progress {0} / {1} · OK {2} · Failed {3}")
    .replace("{0}",String(state.completed)).replace("{1}",String(state.total))
    .replace("{2}",String(state.success)).replace("{3}",String(state.failed));
  const failed=by("recipeFailed");
  failed.replaceChildren();
  for(const row of (state.results||[]).filter(row=>row.ok===false)){
    const line=document.createElement("p");
    line.textContent=l("失败：","Failed: ")+(row.email||"")+(row.error?l(" — "," — ")+row.error:"");
    failed.append(line);
  }
  failed.hidden=!failed.childElementCount;
  if(state.message&&state.message.includes("正在停止")) by("recipeStop").disabled=true;
}
function scheduleRecipePoll(delay){
  clearTimeout(recipeTimer);
  if(!recipeBusy)return;
  recipeTimer=setTimeout(()=>{void pollRecipe();},delay);
}
async function pollRecipe(){
  recipeTimer=0;
  if(!recipeBusy||recipePolling)return;
  recipePolling=true;
  let state;
  try{state=await invoke("recipe-status");}
  catch{
    recipePolling=false;
    if(recipeBusy) scheduleRecipePoll(1200);
    return;
  }
  recipePolling=false;
  if(!recipeBusy)return;
  recipeState=state;
  if(state.active){
    renderRecipeState(state);
    scheduleRecipePoll(650);
  }else finishRecipe(state);
}
function finishRecipe(state){
  recipeBusy=false;
  recipeStarting=false;
  recipePolling=false;
  recipeStopPending=false;
  clearTimeout(recipeTimer);
  recipeTimer=0;
  document.body.classList.remove("recipe-running");
  by("recipeStatus").hidden=true;
  by("recipeStop").disabled=false;
  active={live:[]};
  renderList();
  renderState(active);
  renderRecipeReport(state);
  by("recipePage").hidden=false;
  by("recipeSetup").hidden=true;
  by("recipeReport").hidden=false;
  by("welcome").hidden=true;
  invoke("uncover").catch(()=>{});
}
function reportConfigLines(config){
  const lines=[];
  const phone=config.phone||{};
  if(phone.ok===false) lines.push(l("手机号：状态未知","Phone check failed")+(phone.http?`（HTTP ${phone.http}）`:""));
  else lines.push(phone.bound?l("手机号：已绑定","Phone: linked"):l("手机号：授权前未检测到绑定","Phone: no link detected before authorization"));
  const device=config.device||{};
  lines.push(device.ok?l("设备代码登录：已开启","Device code sign-in: enabled"):l("设备代码登录：开启失败","Device code sign-in: failed")+(device.http?`（HTTP ${device.http}）`:""));
  const age=config.age||{};
  if(!age.ok) lines.push(l("年龄状态：检查失败","Age status: check failed")+(age.http?`（HTTP ${age.http}）`:""));
  else{
    let text=l("年龄：","Age: ");
    if(age.status==="over_18") text+=l("18 岁或以上","18 or older");
    else if(age.status==="under_18") text+=l("未满 18 岁（青少年保护）","under 18 (teen protections)");
    else text+=l("待确认","not confirmed");
    if(age.verified) text+=l("，已验证"," · verified");
    if(age.canVerify) text+=l("；可发起验证，需本人完成 Persona 自拍/证件核验"," · verification available; you must complete Persona's selfie/ID check");
    lines.push(text);
  }
  const email=config.emailChange||{};
  if(!email.ok) lines.push(l("邮箱更换资格：检查失败","Email-change eligibility: check failed")+(email.http?`（HTTP ${email.http}）`:""));
  else if(email.eligible) lines.push(l("邮箱：当前可更换","Email: change is available")+(email.type?l(`（方式：${email.type}）`,` (method: ${email.type})`):""));
  else lines.push(l("邮箱：当前不可更换","Email: change is not available"));
  if(config.ok===false) lines.push(l("账户配置：核验未完成","Account setup: verification incomplete")+(config.error?`：${config.error}`:""));
  return lines;
}
function renderRecipeReport(state){
  let message=state.outcome==="completed"?l("自动登录已完成","Automation completed"):state.outcome==="stopped"?l("自动登录已停止","Automation stopped"):l("自动登录已中止","Automation aborted");
  message+=" · "+l(`成功 ${state.success} 个，失败 ${state.failed} 个`,`${state.success} succeeded, ${state.failed} failed`);
  if(state.outcome!=="completed"&&state.message) message+=" · "+state.message;
  by("recipeReportMessage").textContent=message;
  const desktop=state.desktop;
  if(desktop&&desktop.ok){
    const required=["low","medium","high","xhigh","persistent","max","ultra"];
    const all=Array.isArray(desktop.efforts)&&required.every(level=>desktop.efforts.includes(level));
    by("recipeDesktop").textContent=all?l("Codex 桌面偏好：全部推理级别和 Persistent 模式已开启（全局设置，只需设置一次）。","Codex desktop preferences: all reasoning levels and Persistent mode are enabled (global, applied once)."):l("Codex 桌面偏好：已检查，但部分推理级别未启用。","Codex desktop preferences: checked, but some reasoning levels are not enabled.");
  }else if(desktop){
    by("recipeDesktop").textContent=l("Codex 桌面偏好未能自动设置：","Could not apply Codex desktop preferences: ")+(desktop.error||l("未知错误","unknown error"));
  }else by("recipeDesktop").textContent="";
  const host=by("recipeResults");
  host.replaceChildren();
  for(const row of state.results||[]){
    const card=document.createElement("article");
    card.className="recipe-result"+(row.ok?"":" bad");
    const head=document.createElement("div");
    head.className="result-head";
    const mail=document.createElement("span");
    mail.className="mail";
    mail.textContent=row.email||"";
    const tag=document.createElement("span");
    tag.className="tag";
    tag.textContent=row.ok?l("成功","Succeeded"):l("失败","Failed");
    head.append(mail,tag);
    card.append(head);
    if(!row.ok&&row.error){
      const p=document.createElement("p");
      p.className="detail";
      p.textContent=row.error;
      card.append(p);
    }
    if(row.loginOnly){
      const p=document.createElement("p");
      p.className="detail";
      p.textContent=l("账号已在 CapySwitch：仅登录专属浏览器环境，未重新授权或切换登录。","Account already in CapySwitch: signed into its dedicated browser profile without reauthorizing or switching the active login.");
      card.append(p);
    }
    if(row.config){
      const ul=document.createElement("ul");
      for(const line of reportConfigLines(row.config)){
        const li=document.createElement("li");
        li.textContent=line;
        ul.append(li);
      }
      card.append(ul);
    }
    host.append(card);
  }
}
function closeRecipeReport(){
  if(recipeBusy||recipeStarting)return;
  setRecipeModalLock(false);
  by("recipePage").hidden=true;
  by("recipeReport").hidden=true;
  by("recipeSetup").hidden=false;
  clearVault();
  by("recipeDesktop").textContent="";
  by("recipeResults").replaceChildren();
  active={live:[]};
  renderState(active);
  by("welcome").hidden=false;
  command("status");
}
by("recipeDone").onclick=closeRecipeReport;
by("recipeStop").onclick=async()=>{
  if(!recipeBusy||recipeStopPending)return;
  recipeStopPending=true;
  by("recipeStop").disabled=true;
  try{
    const state=await invoke("recipe-stop");
    recipeStopPending=false;
    if(!recipeBusy)return;
    recipeState=state;
    if(state.active){
      renderRecipeState(state);
      scheduleRecipePoll(100);
    }else finishRecipe(state);
  }catch{
    recipeStopPending=false;
    if(recipeBusy) by("recipeStop").disabled=false;
  }
};
window.addEventListener("resize",()=>command("resize"));
setInterval(()=>{if(active.id && !document.hidden && !recipeBusy)command("status");},1200);
window.codexAuth?.onWorkspaceProfile?.((state)=>{
  if(!state || !state.id || modelChecks.open) return;
  if(!by("recipeReport").hidden) closeRecipeReport();
  else if(!by("recipePage").hidden) closeRecipeSetup();
  reloadProfilesFromStorage();
  archived=false;
  by("find").value="";
  by("editor").hidden=true;
  by("notice").textContent="";
  active=state;
  recent=state.id;
  try{localStorage.setItem("capy.browser.last",recent);}catch{}
  renderList();
  renderState(active);
});
renderList();
renderState(active);
command("status").then(()=>{if(active.id && !authorizing) invoke("uncover").catch(()=>{});});
