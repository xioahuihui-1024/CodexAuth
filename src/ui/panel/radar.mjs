import { api, node, setText } from "../shared/ui.mjs";

const page = document.getElementById("radarPage");
const l = (zh,en) => document.documentElement.lang === "en" ? en : zh;
const feeds = {
  speed: { ttl: 60000 },
  history: { ttl: 300000 },
  bulletin: { ttl: 900000 },
};
let active = false, timer, selected = "", onlyCodex = false;

function el(parent, tag, cls, text) {
  const child = node(tag, cls);
  if (text !== undefined) setText(child, text);
  parent.append(child);
  return child;
}
function button(parent, cls, text, action) {
  const b = el(parent, "button", cls, text);
  b.type = "button";
  b.onclick = action;
  return b;
}
const bar = el(page,"div","radar-bar");
const heading = el(bar,"h2");
const status = el(bar,"span","radar-status");
status.setAttribute("role","status");
const source = button(bar,"ghost-btn","",async () => {
  try { await api.openAppLink("codex-radar"); }
  catch { setText(status,l("无法打开原站","Cannot open source")); }
});
const refresh = button(bar,"ghost-btn","",()=>load(true));
const scroller = el(page,"div","scrolling-cards radar-scroll");
const hero = el(scroller,"section","radar-hero");
const notices = el(scroller,"div","radar-notices");
const panel = el(scroller,"section","radar-card");
const tools = el(panel,"div","radar-tools");
const title = el(tools,"h3");
const filters = el(tools,"div","radar-filters");
const modes = [false,true].map(value => button(filters,"","",()=>{
  onlyCodex=value;
  render();
}));
const search = el(tools,"input","radar-search");
search.type="search";
search.oninput=()=>render();
const models = el(panel,"div","radar-models");
const news = el(scroller,"section","radar-card radar-news");
const foot = el(scroller,"p","radar-note");

const stamp = time => {
  const d = new Date(time);
  return !time || !Number.isFinite(+d) ? "—" : d.toLocaleString(l("zh-CN","en-GB"),{
    month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false
  });
};
const count = n => Number.isFinite(n) ? n.toLocaleString("en-US") : "—";
const rate = n => Number.isFinite(n) ? n.toFixed(1) : "—";
function freshness(feed) {
  if (!feed.data) return feed.pending ? l("正在读取…","Loading…") : l("暂不可用","Unavailable");
  const at = feed.data.asOf || feed.data.updated;
  const outdated = feed !== feeds.bulletin && (!Number.isFinite(Date.parse(at)) || Date.now()-Date.parse(at)>15*60000);
  const note = feed.failed ? l("刷新失败 · 上次数据","Retry failed · cached") :
    outdated ? l("较早快照","Older snapshot") :
    feed.data.complete === false ? l("部分数据","Partial") : l("来源更新","Published");
  return note+" "+stamp(at);
}

function plot(parent, model) {
  const feed=feeds.history;
  const points=feed.data?.items.find(x=>x.model===model)?.points || [];
  const valid=points.filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y));
  const strip=el(parent,"div","radar-plot-head");
  el(strip,"b","",l("24 小时走势","24h trend"));
  const info=el(strip,"span","",freshness(feed));
  if (valid.length<2) {
    el(parent,"small","",!feed.data ? freshness(feed) : l("该模型暂无足够样本","Not enough samples for this model"));
    return;
  }
  const low=Math.min(...valid.map(p=>p[1])), high=Math.max(...valid.map(p=>p[1]));
  const end=Date.parse(feed.data.asOf), start=end-86400000;
  if(!Number.isFinite(end)) return;
  const chart=document.createElementNS("http://www.w3.org/2000/svg","svg");
  chart.setAttribute("viewBox","0 0 480 98");
  chart.setAttribute("role","img");
  chart.setAttribute("aria-label",model+" · "+rate(low)+" – "+rate(high)+" tok/s");
  parent.append(chart);
  function shape(kind,attrs,label){
    const item=document.createElementNS(chart.namespaceURI,kind);
    for(const [k,v] of Object.entries(attrs)) item.setAttribute(k,v);
    if(label) item.textContent=label;
    chart.append(item);
    return item;
  }
  const x=t=>42+432*(t-start)/86400000;
  const y=n=>high===low ? 41 : 73-61*(n-low)/(high-low);
  for(const v of [low,high]) {
    shape("line",{x1:42,x2:474,y1:y(v),y2:y(v),stroke:"#ffffff26"});
    shape("text",{x:0,y:y(v)+4},rate(v));
    if(low===high) break;
  }
  let path="",previous=0;
  for(const [at,n] of points) {
    if(!Number.isFinite(n)||!Number.isFinite(at)||at<start||at>end){ previous=0; continue; }
    path+=(previous && at-previous<=360000?"L":"M")+x(at)+" "+y(n);
    previous=at;
  }
  shape("path",{d:path,stroke:"#74e7cf","stroke-width":1.8,"stroke-linejoin":"round",fill:"none"});
  for(const [h,label] of [[24,"−24h"],[12,"−12h"],[0,stamp(end).slice(-5)]])
    shape("text",{x:x(end-h*3600000),y:94,"text-anchor":h===24?"start":h===0?"end":"middle"},label);
  const pin=shape("circle",{r:4,fill:"#fff",visibility:"hidden"});
  chart.onpointermove=e=>{
    const point=chart.createSVGPoint();
    point.x=e.clientX; point.y=e.clientY;
    const px=point.matrixTransform(chart.getScreenCTM().inverse()).x;
    const target=start+(px-42)/432*86400000;
    const closest=valid.reduce((a,b)=>Math.abs(a[0]-target)<Math.abs(b[0]-target)?a:b);
    const [at,n]=closest;
    const missing=Math.abs(at-target)>310000;
    pin.setAttribute("visibility",missing?"hidden":"visible");
    pin.setAttribute("cx",x(at));
    pin.setAttribute("cy",y(n));
    setText(info,missing ? l("该时段无样本","No sample") : stamp(at)+"  ·  "+rate(n)+" tok/s");
  };
  chart.onpointerleave=()=>{pin.setAttribute("visibility","hidden");setText(info,freshness(feed));};
}

function render() {
  const top=scroller.scrollTop;
  const busy=Object.values(feeds).some(f=>f.pending);
  const failed=Object.values(feeds).filter(f=>f.failed).length;
  setText(heading,l("Codex 雷达","Codex Radar"));
  setText(status,busy ? l("正在刷新…","Refreshing…") : failed ? l("部分来源未更新","Some feeds unavailable") : l("公开数据 · 本地时间","Public data · local time"));
  setText(source,l("查看原站 ↗","Source ↗"));
  setText(refresh,l("刷新","Refresh"));
  refresh.disabled=busy;
  setText(title,l("模型均速 · 近 5 分钟","Model speed · 5 min"));
  modes.forEach((b,i)=>{
    setText(b,i ? l("含 Codex","With Codex") : l("全部","All"));
    b.setAttribute("aria-pressed",String(onlyCodex===Boolean(i)));
  });
  search.placeholder=l("搜索模型","Find model");
  search.setAttribute("aria-label",search.placeholder);
  const query=search.value.toLowerCase().trim();
  const rows=(feeds.speed.data?.items||[]).filter(r=>(!onlyCodex||r.codex)&&r.model.toLowerCase().includes(query));
  const choice=rows.find(m=>m.model===selected) || rows.find(m=>m.codex && m.rate!=null) || rows[0];
  hero.replaceChildren();
  const lead=el(hero,"div","radar-lead");
  el(lead,"small","",l("社区实测 · 近 5 分钟","Community · 5 min"));
  el(lead,"h3","",choice?.model || (feeds.speed.data ? l("无匹配模型","No match") : freshness(feeds.speed)));
  const speed=el(lead,"div","radar-speed");
  el(speed,"strong","",rate(choice?.rate));
  el(speed,"span","","tok/s");
  if (choice) el(lead,"span","",count(choice.requests)+l(" 次请求　"," requests　")+count(choice.devices)+l(" 台设备"," devices")+(choice.low?l(" · 样本少"," · low sample"):""));
  el(lead,"small","",freshness(feeds.speed));
  if(choice) plot(el(hero,"div","radar-plot"),choice.model);
  models.replaceChildren();
  const max=rows.reduce((n,r)=>Math.max(n,r.rate??0),1);
  const labels=el(models,"div","radar-model radar-columns");
  for(const text of [l("模型","Model"),"tok/s",l("请求","Requests"),l("设备","Devices")])el(labels,"span","",text);
  for(const m of rows){
    const item=button(models,"radar-model","",()=>{selected=m.model;render();scroller.scrollTop=0;models.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});});
    item.setAttribute("aria-pressed",String(m===choice));
    const name=el(item,"span","",m.model);
    name.title=m.model;
    if(m.low) el(name,"small","",l(" 样本少"," Low sample"));
    const meter=el(item,"div","radar-meter");
    el(meter,"i").style.width=Math.max(0,100*m.rate/max)+"%";
    el(meter,"b","",rate(m.rate));
    el(item,"span","",count(m.requests));
    el(item,"span","",count(m.devices));
  }
  if(!rows.length)el(models,"p","radar-note",feeds.speed.data?l("当前筛选没有结果","No matching models"):freshness(feeds.speed));
  const bulletin=feeds.bulletin;
  notices.replaceChildren();
  for(const kind of ["hard_reset","banked_reset"]){
    const r=bulletin.data?.resets.find(v=>v.kind===kind);
    const box=el(notices,"div","radar-card");
    const caption=el(box,"div","radar-tools");
    el(caption,"b","",kind==="hard_reset"?l("最近额度重置","Quota reset"):l("最近重置卡动态","Reset credits"));
    el(caption,"small","",freshness(bulletin));
    el(box,"strong","",r?.headline || (bulletin.data ? l("暂无公告","No bulletin") : "—"));
  }
  news.replaceChildren();
  el(news,"h3","",l("雷达站快讯","Radar headlines"));
  if(!bulletin.data?.news.length)el(news,"p","radar-note",bulletin.data ? l("暂无快讯","No headlines") : freshness(bulletin));
  for(const v of bulletin.data?.news||[]){
    const row=el(news,"div");
    el(row,"time","",stamp(v.time));
    el(row,"span","",v.title);
    el(row,"small","",v.origin || "Codex Radar");
  }
  setText(foot,l("来源为 Codex 雷达站和速蹬雷达站。「含 Codex」筛选有 Codex 样本的模型，均速包含所有来源。社区数据仅供参考，个人额度以总览为准。","Sources: Codex Radar and Speed Radar. With Codex selects models sampled by Codex. Speeds cover all sources. See Overview for personal quotas."));
  scroller.scrollTop=top;
}
async function load(force=false) {
  if (!active || document.hidden) return;
  clearTimeout(timer);
  const now=Date.now();
  const jobs=Object.entries(feeds).map(async ([key,f])=>{
    if(f.pending || (!force && f.at && now-f.at<(f.failed?60000:f.ttl))) return;
    f.pending=true;
    try {
      const data=await api.radarFeed(key);
      if(!data || !Array.isArray(key==="bulletin"?data.news:data.items)) throw Error();
      f.data=data;
      f.failed=false;
    } catch { f.failed=true; }
    finally {
      f.at=Date.now();
      f.pending=false;
      if(active&&!document.hidden) render();
    }
  });
  render();
  await Promise.all(jobs);
  clearTimeout(timer);
  if(active&&!document.hidden) timer=setTimeout(load,60000);
}
export function radarVisible(visible) {
  active=visible;
  clearTimeout(timer);
  if(active) load();
}
document.addEventListener("visibilitychange",()=>radarVisible(active));
document.addEventListener("languagechange",()=>{if(active) render();});
