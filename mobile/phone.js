/* Vendored from lanchoxie/remote_codex @ 51d4fcc7a12fa62b2a5293a1555f653e7ee6ac5d
apps/mobile-web/public/image-preview.js and ui/composer-mobile-layout.js
MIT License

Copyright (c) 2026 lanchoxie

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(function initImagePreview(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.RemoteCodexImagePreview = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, (root) => {
  'use strict';

  const CLOSED_STATE = Object.freeze({
    open: false,
    src: '',
    title: '',
    subtitle: '',
    downloadUrl: '',
  });

  function text(value) {
    return String(value == null ? '' : value);
  }

  function createImagePreviewController(options = {}) {
    const document = options.document || root.document || null;
    const getElement = options.getElement || ((id) => document?.getElementById(id));
    const getState = options.getState || (() => CLOSED_STATE);
    const setState = options.setState || (() => {});
    const syncModalBodyState = typeof options.syncModalBodyState === 'function'
      ? options.syncModalBodyState
      : () => {};
    let bound = false;

    function render() {
      const overlay = getElement('image-preview-overlay');
      if (!overlay) return;

      const preview = getState() || CLOSED_STATE;
      const isOpen = Boolean(preview.open && preview.src);
      overlay.classList.toggle('hidden', !isOpen);
      overlay.setAttribute('aria-hidden', isOpen ? 'false' : 'true');

      const image = getElement('image-preview-img');
      if (image) {
        image.src = isOpen ? text(preview.src) : '';
        image.alt = text(preview.title) || 'Image preview';
      }

      const title = getElement('image-preview-title');
      if (title) title.textContent = text(preview.title) || 'Image preview';

      const subtitle = getElement('image-preview-subtitle');
      if (subtitle) subtitle.textContent = text(preview.subtitle);

      const openLink = getElement('image-preview-open-link');
      if (openLink) {
        openLink.href = isOpen ? text(preview.src) : '#';
        openLink.classList.toggle('hidden', !isOpen);
      }

      const saveLink = getElement('image-preview-save-link');
      if (saveLink) {
        saveLink.href = isOpen ? (text(preview.downloadUrl) || text(preview.src)) : '#';
        saveLink.download = text(preview.title) || 'image';
        saveLink.classList.toggle('hidden', !isOpen);
      }

      syncModalBodyState();
    }

    function open(input = {}) {
      const src = text(input.src).trim();
      if (!src) return false;
      setState({
        open: true,
        src,
        title: text(input.title) || 'Image preview',
        subtitle: text(input.subtitle),
        downloadUrl: text(input.downloadUrl) || src,
      });
      render();
      return true;
    }

    function close() {
      setState({ ...CLOSED_STATE });
      render();
    }

    function bind() {
      if (bound || !document) return;
      const overlay = getElement('image-preview-overlay');
      const closeButton = getElement('image-preview-close-button');
      if (overlay) {
        overlay.addEventListener('click', (event) => {
          if (event.target === event.currentTarget) close();
        });
      }
      if (closeButton) closeButton.addEventListener('click', close);
      bound = true;
    }

    return Object.freeze({
      bind,
      close,
      isOpen: () => Boolean(getState()?.open && getState()?.src),
      open,
      render,
    });
  }

  return Object.freeze({
    CLOSED_STATE,
    createImagePreviewController,
  });
}));

(function initComposerMobileLayout(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.RemoteCodexComposerMobileLayout = api;
    root.RemoteCodexComposerMobileLayoutController = api.createComposerMobileLayout({
      document: root.document,
      window: root,
    });
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const MOBILE_QUERY = '(max-width: 720px)';
  const INPUT_MIN_HEIGHT = 56;
  const INPUT_MAX_HEIGHT = 192;

  function createComposerMobileLayout(options = {}) {
    const document = options.document || globalThis.document;
    const window = options.window || document?.defaultView || globalThis.window;
    const settings = document?.getElementById('composer-next-turn-settings');
    const input = document?.getElementById('input-text');
    const composer = document?.getElementById('input-form');
    if (!settings || !input || !window) return Object.freeze({ destroy() {} });

    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY)
      : null;
    let isMobile = media ? media.matches : Number(window.innerWidth) <= 720;
    const resizeObserver = typeof window.ResizeObserver === 'function' && composer
      ? new window.ResizeObserver(() => updateDockSpace())
      : null;

    function updateDockSpace() {
      if (!isMobile || !composer) {
        document.documentElement.style.removeProperty('--mobile-composer-height');
        return;
      }
      const height = Math.ceil(composer.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--mobile-composer-height', `${height}px`);
    }

    function resizeInput() {
      if (!isMobile) {
        input.style.removeProperty('height');
        input.style.removeProperty('overflow-y');
        updateDockSpace();
        return;
      }
      input.style.height = 'auto';
      const viewportHeight = Math.max(INPUT_MIN_HEIGHT, Number(window.innerHeight) || 800);
      const maxHeight = Math.min(INPUT_MAX_HEIGHT, Math.round(viewportHeight * 0.32));
      const contentHeight = Math.max(INPUT_MIN_HEIGHT, input.scrollHeight || INPUT_MIN_HEIGHT);
      input.style.height = `${Math.min(contentHeight, maxHeight)}px`;
      input.style.overflowY = contentHeight > maxHeight ? 'auto' : 'hidden';
      updateDockSpace();
    }

    function syncViewport(event) {
      const nextIsMobile = typeof event?.matches === 'boolean'
        ? event.matches
        : media ? media.matches : Number(window.innerWidth) <= 720;
      if (nextIsMobile !== isMobile) {
        isMobile = nextIsMobile;
      }
      resizeInput();
    }

    settings.open = false;
    input.addEventListener('input', resizeInput);
    input.addEventListener('focus', resizeInput);
    window.addEventListener('resize', resizeInput);
    settings.addEventListener('toggle', updateDockSpace);
    resizeObserver?.observe(composer);
    if (media?.addEventListener) media.addEventListener('change', syncViewport);
    else media?.addListener?.(syncViewport);
    resizeInput();

    return Object.freeze({
      resizeInput,
      destroy() {
        input.removeEventListener('input', resizeInput);
        input.removeEventListener('focus', resizeInput);
        window.removeEventListener('resize', resizeInput);
        settings.removeEventListener('toggle', updateDockSpace);
        resizeObserver?.disconnect();
        document.documentElement.style.removeProperty('--mobile-composer-height');
        if (media?.removeEventListener) media.removeEventListener('change', syncViewport);
        else media?.removeListener?.(syncViewport);
      },
    });
  }

  return Object.freeze({ createComposerMobileLayout, MOBILE_QUERY, INPUT_MIN_HEIGHT, INPUT_MAX_HEIGHT });
}));


// CapySwitch browser client
"use strict";
const $ = id => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
function b64(data){
  let s="";
  for(let i=0;i<data.length;i+=16384)s+=String.fromCharCode(...data.subarray(i,i+16384));
  return btoa(s).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
const bytes = s => Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const hash = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const keyOf = async s => ({key:await crypto.subtle.importKey("raw",bytes(s),"AES-GCM",false,["encrypt","decrypt"]),route:await hash(s)});
let db, device, current="", epoch="", projects=[], threads=[], archive=false, sending=false, reading=false, next="", recent="", lastList=0;
let saved = new Map(), session=0;
const submitted=[];
const drafts = new Map();
const layout=RemoteCodexComposerMobileLayout.createComposerMobileLayout({
  document:{documentElement:document.documentElement,getElementById:id=>$(({"input-text":"draft","input-form":"compose"})[id]||id)},window
});
let previewState, selection=null, modelKey="", catalog=[], lastPrefs="", converting=false;
const preview=RemoteCodexImagePreview.createImagePreviewController({getState:()=>previewState,setState:s=>previewState=s});
preview.bind();
$("image-preview-img").onclick=()=> $("image-preview-img").classList.toggle("full");
document.addEventListener("keydown",e=>{if(e.key==="Escape")preview.close()});
function showImage(src,title){
  $("image-preview-img").classList.remove("full");
  preview.open({src,title});
}
const urls=new Set();
function objectURL(blob){
  const url=URL.createObjectURL(blob);urls.add(url);return url;
}
function leaveMedia(){
  preview.close();
  observer.disconnect();
  for(const url of urls)URL.revokeObjectURL(url);
  urls.clear();clearPhoto();
}
function clearPhoto(){
  selection=null;
  $("file").value="";
  $("thumb").removeAttribute("src");
  $("picked").hidden=true;
}
$("pick").onclick=()=>$("file").click();
$("removePhoto").onclick=clearPhoto;
$("thumb").onclick=()=>showImage($("thumb").src,"photo.jpg");
$("file").onchange=async()=>{
  const f=$("file").files[0];
  if(!f||sending||converting)return;
  const stamp=session;
  const src=URL.createObjectURL(f);
  converting=true;
  try{
    const img=new Image();img.src=src;await img.decode();
    if(stamp!==session)return;
    const canvas=document.createElement("canvas");
    const factor=Math.min(1,2048/Math.max(img.width,img.height));
    canvas.width=Math.max(1,Math.round(img.width*factor));canvas.height=Math.max(1,Math.round(img.height*factor));
    const c=canvas.getContext("2d");
    c.fillStyle="#fff";c.fillRect(0,0,canvas.width,canvas.height);c.drawImage(img,0,0,canvas.width,canvas.height);
    const jpeg=canvas.toDataURL("image/jpeg",.86);
    if(!jpeg.startsWith("data:image/jpeg;base64,")||jpeg.length>2800000)throw Error();
    selection=jpeg;
    $("thumb").src=jpeg;$("picked").hidden=false;
    $("notice").textContent="发送时图片将保存到电脑，供 Codex 读取";
  }catch{$("notice").textContent="无法转换该图片，请选择较小的普通照片。"}
  finally{URL.revokeObjectURL(src);converting=false}
};
const levels={none:"关闭",minimal:"最低",low:"低",medium:"中",high:"高",xhigh:"极高",max:"最大",ultra:"超高"};
function titleOf(id){return (id||"").replace(/^gpt-/,"GPT-")}
function efforts(value=""){
  const model=catalog.find(m=>m.id===($("model").value||modelKey));
  const label=$("model").value?"默认":(levels[$("effort").dataset.current]||"跟随");
  $("effort").replaceChildren(new Option("强度 · "+label,""),...(model?.efforts||[]).map(x=>new Option(levels[x]||x,x)));
  $("effort").value=value;
  if($("effort").selectedIndex<0)$("effort").value="";
}
function preferences(page){
  const key=JSON.stringify([page.model,page.thinking,page.models,page.epoch]);
  if(key===lastPrefs)return;
  lastPrefs=key;modelKey=page.model;catalog=page.models||[];
  const original=$("model").value,level=$("effort").value;
  $("model").replaceChildren(new Option("跟随 · "+(titleOf(modelKey)||"会话"),""),...catalog.map(m=>new Option(titleOf(m.id),m.id)));
  if(catalog.some(m=>m.id===original))$("model").value=original;
  $("effort").dataset.current=page.thinking||"";
  efforts(level);
}
$("model").onchange=()=>{efforts();$("notice").textContent="下次发送时应用 · 运行中的任务不变"};
$("effort").onchange=()=>{$("notice").textContent="下次发送时应用 · 运行中的任务不变"};
$("feed").onscroll=()=>{const f=$("feed");$("latest").hidden=f.scrollHeight-f.clientHeight-f.scrollTop<200};
$("latest").onclick=()=>$("feed").scrollTop=$("feed").scrollHeight;
function picture(src,name){
  const img=new Image();img.src=src;img.alt=name;img.className="inline-img";
  img.onclick=()=>showImage(src,name);
  return img;
}
function deferred(label,load,auto){
  const button=node("button",label,"attachment");
  const stamp=session;
  button.onclick=async()=>{
    if(button.disabled||stamp!==session)return;
    observer.unobserve(button);
    button.disabled=true;button.textContent="加载中…";
    try{
      const media=await load(button,stamp);
      if(session!==stamp||!button.isConnected)return;
      const f=$("feed"),tail=f.scrollHeight-f.scrollTop-f.clientHeight<110;
      button.replaceWith(media);
      if(tail)f.scrollTop=f.scrollHeight;
    }catch{button.disabled=false;button.textContent="重试 · "+label}
  };
  if(auto)observer.observe(button);
  return button;
}
const observer=new IntersectionObserver(entries=>{
  for(const item of entries)if(item.isIntersecting)item.target.click();
},{root:$("feed"),rootMargin:"100px"});
function inlineImage(args,label){
  return deferred(label,async()=>{
    const data=await request({op:args.photo?"photo":"images",thread:current,...args});
    if(!/^data:image\/(png|jpeg|gif|webp);base64,/.test(data.url))throw Error();
    const img=picture(data.url,"image."+data.url.slice(11,data.url.indexOf(";")));
    await img.decode();return img;
  },true);
}
function attachment(file){
  const size=file.size<1048576?Math.ceil(file.size/1024)+" KB":(file.size/1048576).toFixed(1)+" MB";
  const video=file.type.startsWith("video/"),audio=file.type.startsWith("audio/"),image=file.type.startsWith("image/");
  const label=(video||audio?"▶  ":"↓  ")+file.name+" · "+size;
  return deferred(label,async(button,stamp)=>{
    const chunks=[];
    for(let offset=0;offset<file.size;){
      if(stamp!==session)throw Error();
      const part=await request({op:"file",thread:current,handle:file.id,offset});
      const buf=bytes(part.data);
      if(!buf.length||buf.length>file.size-offset||stamp!==session)throw Error();
      chunks.push(buf);offset+=buf.length;
      button.textContent=file.name+" · "+Math.round(offset/file.size*100)+"%";
    }
    const url=objectURL(new Blob(chunks,{type:file.type}));
    if(image){const img=picture(url,file.name);await img.decode();return img}
    const block=node("section","","inline-file");
    const save=node("a","保存 "+file.name+" · "+size);
    save.href=url;save.download=file.name;
    if(video||audio){
      const media=document.createElement(video?"video":"audio");
      media.controls=true;media.playsInline=true;media.src=url;block.append(media);
      media.play().catch(()=>{});
    }
    block.append(save);
    if(!video&&!audio)save.click();
    return block;
  },image&&file.size<=5*1024*1024);
}
function renderMessage(m,row){
  let body=m.text;
  for(const file of m.files||[])body=body.replace(file.link,"");
  row.dataset.body=m.text;
  row.replaceChildren(node("span",body.trim(),"body"));
  if(m.photo)row.append(inlineImage({photo:m.photo},"手机照片"));
  for(const index of m.images||[])row.append(inlineImage({turn:m.turn,index},"图片 "+(index+1)));
  for(const file of m.files||[])row.append(attachment(file));
  if(!m.me&&body.trim()){
    const copy=node("button","复制","copy");
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(body.trim());copy.textContent="已复制"}catch{copy.textContent="请长按文字复制"}
      setTimeout(()=>copy.textContent="复制",1800);
    };
    row.append(copy);
  }
}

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
  const packet=new Uint8Array(12+encrypted.byteLength);packet.set(iv);packet.set(new Uint8Array(encrypted),12);const box=b64(packet);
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
  lastPrefs="";$("model").value="";$("effort").value="";$("latest").hidden=true;
  session++;current=t.id;epoch=next=recent="";saved.clear();submitted.length=0;
  $("title").textContent=t.title||"未命名对话";
  $("messages").replaceChildren();
  $("draft").value=drafts.get(current)||"";
  $("notice").textContent=t.archived?"已归档 · 只读":"正在同步…";
  $("activity").textContent="";$("older").hidden=true;
  $("compose").hidden=t.archived;
  $("send").disabled=true;
  view("chat");layout.resizeInput();sync();
}
function add(page,older) {
  const feed=$("feed"),top=feed.scrollTop,height=feed.scrollHeight;
  const tail=height-top-feed.clientHeight<110;
  const rows=[];
  for (const m of page.items) {
    const id=m.id||m.text;
    if(saved.has(id)){
      const row=saved.get(id);
      if(row.dataset.body!==m.text)renderMessage(m,row);
      continue;
    }
    const echo=m.me&&!older?submitted.findIndex(row=>row.dataset.body===m.text):-1;
    if(echo>=0){const el=submitted.splice(echo,1)[0];saved.set(id,el);renderMessage(m,el);continue}
    const row=node("div",m.text,m.me?"me":"agent");
    renderMessage(m,row);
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
        epoch=page.epoch;preferences(page);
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
  leaveMedia();session++;drafts.set(current,$("draft").value);current="";lastList=0;view("home");
};
$("compose").onsubmit=async e=>{
  e.preventDefault();
  const text=$("draft").value.trim()||(selection?"请查看这张图片":"");
  if(!text || !epoch || converting || sending || $("send").disabled)return;
  const before=saved.size;
  sending=true;$("pick").disabled=$("removePhoto").disabled=true;$("send").disabled=true;$("draft").readOnly=true;
  $("notice").textContent="发送中…";
  try{
    const photo=selection?.split(",")[1].replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
    const r=await request({op:"send",thread:current,text,epoch,photo,model:$("model").value,thinking:$("effort").value});
    if(!r.sent)throw Error();
    $("draft").value="";drafts.delete(current);
    if(![...saved.values()].slice(before).some(row=>row.className==="me"&&row.dataset.body===text)){
      const bubble=node("div",text,"me");
      bubble.dataset.body=text;if(selection)bubble.append(picture(selection,"photo.jpg"));submitted.push(bubble);
      $("messages").append(bubble);
      $("feed").scrollTop=$("feed").scrollHeight;
    }
    clearPhoto();layout.resizeInput();$("notice").textContent="已提交到电脑";
    setTimeout(()=>{if($("notice").textContent==="已提交到电脑")$("notice").textContent=""},3500);
  }catch(e){
    $("notice").textContent=(e.message||"未确认送达")+" 请核对桌面对话，未自动重发。";
  }finally{sending=false;$("pick").disabled=$("removePhoto").disabled=false;$("draft").readOnly=false;await sync()}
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
