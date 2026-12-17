const by = id => document.getElementById(id);
const english = localStorage.getItem("codexauth.language") === "en";
document.documentElement.lang = english ? "en" : "zh-CN";
const l = (zh,en) => english ? en : zh;
const strings = {
  add:l("新建环境","New profile"), profiles:l("浏览器环境","Profiles"),
  alias:l("环境名称","Profile name"), cancel:l("取消","Cancel"), pause:l("全部休眠","Sleep all"),
  title:l("每个账号，一个独立环境","A separate space for each account"),
  detail:l("为自己的账号创建环境，在网页上完成首次登录。下次直接点击环境名称，继续使用仍然有效的登录状态。","Create a profile for your own account and sign in on the website. Select it again to reuse a valid session."),
  tip:l("这里只切换网页。添加或重新授权 Codex 请回到「账号」页使用系统浏览器。部分第三方登录不支持内嵌浏览器。","Web sessions only. Use Accounts and the system browser to authorize Codex. Some sign-in providers block embedded browsers."),
  limit:l("最多保留两个网页。较早的页面会关闭，请先保存草稿。","Only two pages stay open. Save drafts before switching."),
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
let recent=localStorage.getItem("capy.browser.last");

function save(next) {
  try { localStorage.setItem(key,JSON.stringify(next)); profiles=next; return true; }
  catch { by("notice").textContent=l("无法保存环境","Could not save profile"); return false; }
}
function button(label, cls, fn) {
  const b=document.createElement("button");
  b.type="button";
  b.className=cls;
  b.textContent=label;
  b.onclick=fn;
  return b;
}
function renderList() {
  const list=by("list"), scroll=list.scrollTop;
  list.replaceChildren();
  const query=by("find").value.toLowerCase().trim();
  const rows=profiles.filter(p=>!!p.archived===archived && p.name.toLowerCase().includes(query));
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
    icon.textContent=Array.from(p.name)[0]?.toUpperCase() || "·";
    desc.className="desc";
    const name=document.createElement("b"), state=document.createElement("small");
    name.textContent=p.name;
    name.title=p.name;
    state.textContent=archived?l("点击恢复","Restore"):current?l("正在查看","Viewing"):active.live.includes(p.id)?l("后台打开","In background"):p.id===recent?l("最近使用","Recent"):l("未打开","Closed");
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
function editor(profile) {
  editing=profile;
  by("notice").textContent="";
  by("editor").hidden=false;
  by("alias").value=profile?.name||"";
  by("alias").placeholder=l("例如，个人开发","e.g. Personal");
  by("alias").focus();
  by("save").textContent=profile?l("保存","Save"):l("创建并打开","Open");
  by("archive")?.remove();
  if(profile) {
    const a=button(l("归档并保留网页数据","Archive and keep data"),"",()=>archive(profile,true));
    a.id="archive";
    by("editor").append(a);
  }
}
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
  const changed=active.id!==data.id || active.live.join()!==data.live.join();
  active=data;
  if(changed) renderList();
  by("live").textContent=l("已打开 ","Open ")+data.live.length+" / 2";
  by("welcome").hidden=!!data.id;
  by("address").classList.toggle("ready",!!data.host && !data.loading);
  by("current").textContent=profiles.find(p=>p.id===data.id)?.name||"";
  by("host").textContent=(data.host || (data.id?l("正在加载…","Loading…"):"ChatGPT"))+(data.blocked?l(" · 外链或弹窗已拦截"," · Link or popup blocked"):"");
  for(const key of ["back","forward","reload","home","pause"])
    by(key).disabled=!data.id || data[key]===false;
}
async function command(op,...args) {
  if(busy){
    if(op==="resize") resizePending=true;
    if(op==="open" || op==="pause") pending=[op,...args];
    return;
  }
  busy=true;
  if(op==="open") by("notice").textContent=l("正在打开环境…","Opening profile…");
  try {
    const data=await window.__TAURI_INTERNALS__.invoke("bridge",{op:"workspace:action",args:[op,...args]});
    if(op==="open") {
      by("notice").textContent="";
      recent=data.id;
      try { localStorage.setItem("capy.browser.last",recent); } catch { /* Optional shortcut */ }
    }
    renderState(data);
  } catch {
    by("notice").textContent=l("操作失败，请重试或检查 WebView2 运行时。","Try again or check the WebView2 runtime.");
  } finally {
    busy=false;
    if(pending){
      const next=pending;
      pending=null;
      command(...next);
    } else if(resizePending){resizePending=false;command("resize");}
  }
}
for(const b of document.querySelectorAll("[data-action]")){
  b.title=strings[b.id]; b.setAttribute("aria-label",strings[b.id]);
  b.onclick=()=>command(b.id);
}
by("add").onclick=()=>editor();
by("cancel").onclick=()=>{by("editor").hidden=true;by("notice").textContent="";};
by("find").oninput=renderList;
by("archives").onclick=()=>{archived=!archived; by("find").value=""; by("editor").hidden=true; renderList();};
window.addEventListener("resize",()=>command("resize"));
setInterval(()=>{if(active.id && !document.hidden)command("status");},1200);
renderList();
renderState(active);
command("status");
