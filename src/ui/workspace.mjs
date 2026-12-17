const by = id => document.getElementById(id);
const english = localStorage.getItem("codexauth.language") === "en";
document.documentElement.lang = english ? "en" : "zh-CN";
const l = (zh,en) => english ? en : zh;
const strings = {
  add:l("新建环境","New profile"), profiles:l("浏览器环境","Profiles"),
  alias:l("环境名称","Profile name"), cancel:l("取消","Cancel"), pause:l("全部休眠","Sleep all"),
  title:l("每个账号，一个独立环境","A separate space for each account"),
  detail:l("为自己的账号创建环境，在网页上完成首次登录。下次直接点击环境名称，继续使用仍然有效的登录状态。","Create a profile for your own account and sign in on the website. Select it again to reuse a valid session."),
  tip:l("登录后点击「添加到 CapySwitch」，在右侧官方页面确认授权。","Select Add to CapySwitch after signing in and confirm on the official page."),
  authorize:l("添加到 CapySwitch","Add to CapySwitch"),verify:l("官方浏览器授权","Browser authorization"),
  stop:l("取消授权","Cancel authorization"),batch:l("批量创建环境","Create profiles"),
  format:l("每行一个环境名或邮箱，可在末尾加 ----。请勿粘贴密码或密钥。已有环境和归档环境都会参与去重。","One label or email per line. A trailing ---- is optional. Never paste passwords or keys. Includes archived profiles in duplicate checks."),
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
  const changed=active.id!==data.id || active.live.join()!==data.live.join();
  active=data;
  if(changed) renderList();
  by("live").textContent=l("已打开 ","Open ")+data.live.length+" / 2";
  by("welcome").hidden=!!data.id || !by("batchPage").hidden;
  by("authorize").disabled=!!data.loading || !data.id || !["chatgpt.com","auth.openai.com"].includes(data.host) || !!authorizing;
  by("authorize").hidden=!!authorizing;
  by("batch").disabled=!!authorizing;
  by("pause").hidden=!!authorizing;
  by("address").classList.toggle("ready",!!data.host && !data.loading);
  by("current").textContent=profiles.find(p=>p.id===data.id)?.name||"";
  by("url").title=(data.host || (data.id?l("正在加载…","Loading…"):"ChatGPT"))+(data.blocked?l(" · 外链或弹窗已拦截"," · Link or popup blocked"):"");
  if(document.activeElement!==by("url")) by("url").value=data.address || "";
  by("url").disabled=!data.id || authorizing;
  for(const key of ["back","forward","reload","home","pause"])
    by(key).disabled=!data.id || data[key]===false || (!!authorizing && key!=="reload");
}
let authorizing=false, polling=false, stopping=false;
const invoke=(...args)=>window.__TAURI_INTERNALS__.invoke("bridge",{op:"workspace:action",args});
function lockAuth(value){
  authorizing=value;
  by("verification").hidden=!value;
  for(const id of ["list","add","editor","archives","find"]) by(id).inert=value;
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
  try {
    const result=await invoke("auth-status",active.id);
    if(!authorizing || stopping) return;
    if(result.state==="waiting"){
      by("progress").textContent=l("在右侧核对账号并确认授权，完成后会自动添加。","Check your account and confirm on the right.");
    }else if(result.state==="done"){
      await stopAuth(l("账号已保存，当前 Codex 登录未改变。","Saved. Active Codex account unchanged."));
    }else if(result.state!=="starting"){
      await stopAuth(result.state==="cancelled"?l("授权已取消","Authorization cancelled"):l("授权未完成或已超时。","Authorization did not complete or timed out."));
    }
  }catch{ await stopAuth(l("授权页面无法打开。可返回账号页使用官方浏览器流程。","Could not open authorization. Use Accounts for browser sign-in.")); }
  finally {polling=false;}
}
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

async function command(op,...args) {
  if(authorizing && !["resize","status","reload"].includes(op)) return;
  if(busy){
    if(op==="resize") resizePending=true;
    if(op==="open" || op==="pause" || op==="navigate") pending=[op,...args];
    return;
  }
  busy=true;
  if(op==="open") by("notice").textContent=l("正在打开环境…","Opening profile…");
  try {
    const data=await invoke(op,...args);
    if(op==="open" && !by("batchPage").hidden) closeBatch();
    if(op==="open") {
      by("notice").textContent="";
      recent=data.id;
      try { localStorage.setItem("capy.browser.last",recent); } catch { /* Optional shortcut */ }
    }
    renderState(data);
    if(data.authorizing && !authorizing && !stopping) lockAuth(true);
    if(authorizing) await pollAuth();
  } catch {
    by("notice").textContent=op==="navigate"?
      l("无法打开此网址。请输入使用 HTTPS 的网站地址。","Enter a valid HTTPS website address."):
      l("操作失败，请重试或检查 WebView2 运行时。","Try again or check the WebView2 runtime.");
  } finally {
    busy=false;
    if(pending){
      const next=pending;
      pending=null;
      command(...next);
    } else if(resizePending){resizePending=false;command("resize");}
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
by("add").onclick=()=>{closeBatch();editor();};
by("cancel").onclick=()=>{by("editor").hidden=true;by("notice").textContent="";};
by("find").oninput=renderList;
by("archives").onclick=()=>{archived=!archived; by("find").value=""; by("editor").hidden=true; renderList();};
let names=[];
function closeBatch(){
  if (by("batchPage").hidden) return;
  for(const id of ["list","archives","find","add","batch","authorize","address","pause","home","back","forward","reload"]) by(id).inert=false;
  if(active.id) invoke("uncover").catch(()=>{by("notice").textContent=l("请重新打开环境。","Reopen this profile.");});
  by("input").value="";
  names=[];
  by("preview").replaceChildren();
  by("batchPage").hidden=true;
  by("welcome").hidden=!!active.id;
}
function profileLabel(row){
  const name=row.trim().replace(/(?:----\s*)+$/,"").trim();
  if(!name || name.length>96 || /----|[|\t]|https?:\/\/|售后|质保|卡密|验证码|密钥|密码|退款|换绑|商品说明|禁止取消|2FA|[！。；：]/i.test(name)) return "";
  if(name.includes("@")) return /^[^\s@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(name)?name:"";
  return name.length<=28 && /^[\p{L}\p{N}_ .+-]+$/u.test(name) ? name : "";
}
function preview(){
  const seen=new Set(profiles.map(p=>p.name.toLowerCase()));
  names=[];
  let skipped=0,duplicate=0;
  for(const row of by("input").value.split(/\r?\n/)){
    if(!row.trim()) continue;
    const name=profileLabel(row);
    if(!name){skipped++;continue;}
    if(seen.has(name.toLowerCase())){duplicate++;continue;}
    seen.add(name.toLowerCase());
    names.push(name);
  }
  by("summary").textContent=l("可创建 ","Ready ")+names.length+l("　重复 "," · Duplicates ")+duplicate+l("　格式不符 "," · Invalid ")+skipped;
  by("preview").replaceChildren(...names.map(name=>{
    const tag=document.createElement("span");tag.textContent=name;return tag;
  }));
  by("create").disabled=!names.length;
  by("create").textContent=l("创建 ","Create ")+names.length+l(" 个环境"," profiles");
}
by("batch").onclick=async()=>{
  if(busy || authorizing) return;
  if(active.id){
    try { await invoke("cover"); }
    catch {by("notice").textContent=l("请稍后重试。","Try again later.");return;}
  }
  for(const id of ["list","archives","find","add","batch","authorize","address","pause","home","back","forward","reload"]) by(id).inert=true;
  by("notice").textContent="";
  by("editor").hidden=true;
  by("batchPage").hidden=false;
  by("welcome").hidden=true;
  preview();
  by("input").focus();
};
by("input").oninput=preview;
by("input").ondrop=e=>e.preventDefault();
by("input").onpaste=e=>{
  e.preventDefault();
  const raw=e.clipboardData.getData("text/plain");
  if(raw.length>32768){
    by("summary").textContent=l("内容过长，请分批粘贴。","Too many rows. Paste in smaller batches.");
    return;
  }
  const lines=raw.split(/\r?\n/);
  const safe=lines.map(line=>!line.trim()?"":profileLabel(line)||"----");
  const field=by("input");
  const text=safe.join("\n");
  if(field.value.length+text.length-(field.selectionEnd-field.selectionStart)>field.maxLength){
    by("summary").textContent=l("内容过长，请分批粘贴。","Too many rows. Paste in smaller batches.");
    return;
  }
  field.setRangeText(text,field.selectionStart,field.selectionEnd,"end");
  preview();
};
by("dismiss").onclick=closeBatch;
by("create").onclick=()=>{
  preview();
  if(!names.length) return;
  const rows=names.map(name=>({id:crypto.randomUUID(),name}));
  if(!save([...rows,...profiles])) return;
  closeBatch();
  archived=false;
  by("find").value="";
  renderList();
  by("list").scrollTop=0;
  by("notice").textContent=l("已创建 ","Created ")+rows.length+l(" 个环境，点击名称打开。"," profiles. Select one to open.");
};
window.addEventListener("resize",()=>command("resize"));
setInterval(()=>{if(active.id && !document.hidden)command("status");},1200);
renderList();
renderState(active);
command("status").then(()=>{if(active.id && !authorizing) invoke("uncover").catch(()=>{});});
