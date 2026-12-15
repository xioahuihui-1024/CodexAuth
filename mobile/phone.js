"use strict";
const $ = id => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const bytes = s => Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const hash = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const keyOf = async s => ({key:await crypto.subtle.importKey("raw",bytes(s),"AES-GCM",false,["encrypt","decrypt"]),route:await hash(s)});
let db, device, current="", epoch="", projects=[], threads=[], archive=false, sending=false, reading=false, next="", recent="", lastList=0;
let saved = new Map(), session=0;
const submitted=[];
const drafts = new Map();
let photoSession=0;
function photoButton(photo, label) {
  const button=node("button", label, "photo");
  button.onclick=async()=>{
    if(!$("gallery").open){
      $("photos").replaceChildren(button.cloneNode(true));
      $("gallery").showModal();
    }
    const stamp=++photoSession;
    $("photos").replaceChildren(node("p","正在从电脑读取图片…"));
    try{
      const result=await request({op:"images",thread:current,turn:photo.turn,index:photo.index});
      if(stamp!==photoSession)return;
      if(!/^data:image\/(png|jpeg|gif|webp);base64,/.test(result.url))throw Error("不支持的图片格式");
      const img=new Image();
      img.alt="会话图片";
      img.onclick=()=>img.classList.toggle("zoom");
      img.src=result.url;
      await img.decode();
      if(stamp!==photoSession)return;
      $("photos").replaceChildren(img,node("small","轻点切换原始尺寸，长按可保存"));
    }catch(e){if(stamp===photoSession)$("photos").textContent=e.message||"图片暂不可用"}
  };
  return button;
}
$("close").onclick=()=>$("gallery").close();
$("gallery").onclose=()=>{photoSession++;$("photos").replaceChildren()};
$("album").onclick=async()=>{
  const stamp=++photoSession;
  $("photos").replaceChildren(node("p","正在查找历史附件…"));
  $("gallery").showModal();
  try{
    const {images}=await request({op:"images",thread:current});
    if(stamp!==photoSession)return;
    const buttons=images.map((p,i)=>photoButton(p,"图片 "+(i+1)+" · "+new Date(p.time).toLocaleString("zh-CN"))).reverse();
    $("photos").replaceChildren(...(buttons.length?buttons:[node("p","此会话没有可用的内嵌图片")]));
  }catch(e){if(stamp===photoSession)$("photos").textContent=e.message||"读取失败，请稍后再试"}
};
const fragment=location.hash.slice(1);
history.replaceState(null,"","/");
function store(value) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("devices",value===undefined?"readonly":"readwrite");
    const table=tx.objectStore("devices");
    const req=value===undefined?table.get("pc"):value?table.put(value,"pc"):table.delete("pc");
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error);
  });
}
function status(message, ok=false) {
  $("link").textContent=message;
  $("link").dataset.ok=ok?"yes":"no";
}
function view(id) {
  for(const s of ["pair","home","chat"]) $(s).hidden=s!==id;
}
async function request(data, target=device) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode("capy-in-v1")},target.key,enc.encode(JSON.stringify({...data,at:Date.now()})));
  const box=b64(new Uint8Array([...iv,...new Uint8Array(encrypted)]));
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),42000);
  try{
    const response=await fetch("/exchange",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({route:target.route,box}),signal:controller.signal,credentials:"omit"});
    if(!response.ok) throw Error();
    const result=bytes((await response.json()).box);
    const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:result.slice(0,12),additionalData:enc.encode("capy-out-v1:"+b64(iv))},target.key,result.slice(12));
    const value=JSON.parse(dec.decode(clear));
    status("● 已连接",true);
    if(value.error) throw Error(value.error);
    return value;
  } finally {clearTimeout(timer)}
}
async function pair() {
  const code=await keyOf(fragment);
  const raw=b64(crypto.getRandomValues(new Uint8Array(32)));
  const candidate=await keyOf(raw);
  $("code").textContent=candidate.route.slice(0,6).toUpperCase();
  $("help").textContent="请在电脑上核对以上标记，确认一致后允许接管。";
  const end=Date.now()+180000;
  let waiting=false;
  while(Date.now()<end) {
    try {
      if(!waiting) {
        try{await request({op:"pair",device:raw},code);waiting=true}
        catch{await request({op:"ping"},candidate);waiting=true}
        await store(candidate);
      }
      await request({op:"ping"},candidate);
      device=candidate;
      return true;
    } catch {status("等待电脑确认");await sleep(1800)}
  }
  $("help").textContent="配对已超时，请检查电脑网络，取消后重新生成二维码。";
  return false;
}
function node(tag, value, cls=""){
  const el=document.createElement(tag);el.textContent=value;el.className=cls;return el;
}
function renderList(){
  const q=$("search").value.trim().toLowerCase(),pid=$("project").value;
  const labels=new Map(projects.map(p=>[p.id,p.name]));
  const rows=[];
  for(const t of threads){
    const label=labels.get(t.project)||"未归类";
    if(t.archived!==archive || (pid && pid!==(labels.has(t.project)?t.project:"-")) || !(t.title+" "+label).toLowerCase().includes(q))continue;
    const button=node("button",t.title||"未命名对话");
    button.append(node("small",label+" · "+new Date(t.updated*1000).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})));
    button.onclick=()=>enter(t);
    rows.push(button);
  }
  $("list").replaceChildren(...(rows.length?rows:[node("p","没有匹配的会话")]));
  $("archive").setAttribute("aria-pressed",String(archive));
}
async function list(){
  let all=[], page;
  do{
    page=await request({op:"list",offset:all.length});
    all.push(...page.items);
  }while(page.more && page.items.length);
  projects=page.projects;threads=[...new Map(all.map(t=>[t.id,t])).values()];
  const old=$("project").value;
  $("project").replaceChildren(new Option("全部项目 · "+projects.length,""),...projects.map(p=>new Option(p.name,p.id)),new Option("未归类","-"));
  $("project").value=old;
  renderList();lastList=Date.now();
}
function enter(t){
  session++;current=t.id;epoch=next=recent="";saved.clear();submitted.length=0;
  $("title").textContent=t.title||"未命名对话";
  $("messages").replaceChildren();
  $("draft").value=drafts.get(current)||"";
  $("notice").textContent=t.archived?"已归档 · 只读":"正在同步…";
  $("activity").textContent="";$("older").hidden=true;
  $("compose").hidden=t.archived;
  $("send").disabled=true;
  view("chat");sync();
}
function add(page,older) {
  const feed=$("feed"),top=feed.scrollTop,height=feed.scrollHeight;
  const tail=height-top-feed.clientHeight<110;
  const rows=[];
  for (const m of page.items) {
    const id=m.id||m.text;
    if(saved.has(id)){
      const row=saved.get(id);
      if(!m.images?.length && row.textContent!==m.text)row.textContent=m.text;
      continue;
    }
    const echo=m.me&&!older?submitted.findIndex(row=>row.textContent===m.text):-1;
    if(echo>=0){saved.set(id,submitted.splice(echo,1)[0]);continue}
    const row=node("div",m.text,m.me?"me":"agent");
    for(const index of m.images||[])row.append(photoButton({turn:m.turn,index},"查看图片 "+(index+1)));
    if(!older&&!m.me&&$("notice").textContent.startsWith("已提交"))$("notice").textContent="";
    saved.set(id,row);
    rows.push(row);
  }
  if(older){
    $("messages").prepend(...rows);
    feed.scrollTop=top+feed.scrollHeight-height;
  }else{
    $("messages").append(...rows);
    if(tail)feed.scrollTop=feed.scrollHeight;
  }
}
async function sync(older=false) {
  if(reading || !current)return;
  const stamp=session;
  reading=true;
  $("older").disabled=true;
  try {
    let token=older?next:"";
    const pages=[];
    const initial=!recent;
    for(let count=0;count<8;count++){
      const page=await request({op:"read",thread:current,page:token});
      if(session!==stamp)return;
      if(!count&&!older){
        if(epoch && epoch!==page.epoch)$("notice").textContent="电脑已切换账号，请核对草稿后发送。";
        else if(!epoch)$("notice").textContent=page.archived?"已归档 · 只读":"";
        epoch=page.epoch;
        $("activity").textContent=page.active?"生成中":"已同步";
        $("compose").hidden=page.archived;
        $("send").disabled=sending||page.archived;
      }
      pages.push(page);
      if(!page.next || (older && page.items.length))break;
      if(!older && !initial && (page.turn===recent || page.items.some(m=>saved.has(m.id))))break;
      if(initial && (count>=2 || page.items.length>=6))break;
      token=page.next;
    }
    if(older||initial)next=pages.at(-1).next;
    if(!older)recent=pages[0].turn||"empty";
    for(const page of older?pages:pages.reverse())add(page,older);
    if(initial)$("feed").scrollTop=$("feed").scrollHeight;
    $("older").hidden=!next;
  } catch(e){
    if(session!==stamp)return;
    status("重新连接中…");
    $("send").disabled=true;
    if(older){next="";recent="";saved.clear();submitted.length=0;$("messages").replaceChildren()}
    $("activity").textContent=e.message?"会话不可用":"等待电脑";
  }finally{reading=false;$("older").disabled=false}
}
$("older").onclick=()=>sync(true);
$("back").onclick=()=>{
  if(sending)return;
  session++;drafts.set(current,$("draft").value);current="";lastList=0;view("home");
};
$("compose").onsubmit=async e=>{
  e.preventDefault();
  const text=$("draft").value.trim();
  if(!text || !epoch || sending || $("send").disabled)return;
  const before=saved.size;
  sending=true;$("send").disabled=true;$("draft").readOnly=true;
  $("notice").textContent="发送中…";
  try{
    const r=await request({op:"send",thread:current,text,epoch});
    if(!r.sent)throw Error();
    $("draft").value="";drafts.delete(current);
    if(![...saved.values()].slice(before).some(row=>row.className==="me"&&row.textContent===text)){
      const bubble=node("div",text,"me");
      submitted.push(bubble);
      $("messages").append(bubble);
      $("feed").scrollTop=$("feed").scrollHeight;
    }
    $("notice").textContent="已提交到电脑";
    setTimeout(()=>{if($("notice").textContent==="已提交到电脑")$("notice").textContent=""},3500);
  }catch(e){
    $("notice").textContent=(e.message||"未确认送达")+" 请核对桌面对话，未自动重发。";
  }finally{sending=false;$("draft").readOnly=false;await sync()}
};
$("search").oninput=$("project").onchange=renderList;
$("archive").onclick=()=>{archive=!archive;renderList()};
$("forget").onclick=async()=>{
  if(confirm("从本浏览器移除授权？请同时在电脑上撤销手机授权。")){await store(null);location.replace("/")}
};
async function main(){
  view("pair");
  db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open("capyswitch",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("devices");
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  device=await store();
  if(/^[A-Za-z0-9_-]{43}$/.test(fragment)){
    if(!await pair())return;
  }else if(!device){status("未配对");return}
  $("forget").hidden=false;
  view("home");
  while(true){
    if(!document.hidden){
      try{
        if(current)await sync();
        else if(Date.now()-lastList>7000)await list();
      }catch{status("等待电脑上线");if(!threads.length)$("list").textContent="请打开 CapySwitch。若授权已撤销，请重新扫码。"}
    }
    await sleep(current?1600:2000);
  }
}
main().catch(()=>{status("浏览器不可用");$("help").textContent="请使用系统浏览器，允许此站点保存本机数据。"});
