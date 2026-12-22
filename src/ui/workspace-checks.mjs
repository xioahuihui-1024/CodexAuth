const BANK_KEY = "capy.check.questions.v1";
const MODEL_KEY = "capy.check.model.v1";
const BUILTIN = "pelican";
const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_PROMPT = "创建一个独立 HTML，用 SVG 绘制写实风格的鹈鹕骑自行车 2D 动画。请细致绘制白鹈鹕的长喙、喉囊和羽毛，表现自行车的轮辐、曲柄和连续踩踏。请在单个代码块里返回完整 HTML。使用内联 SVG，在 SVG 的第一帧就画出完整画面。使用 SVG 自带的声明式动画，无需外部图像、脚本或资源。";

function readBank(){
  try {
    const rows=JSON.parse(localStorage.getItem(BANK_KEY)||"[]");
    return rows.filter(row=>row && typeof row.id==="string" &&
      ["image","fingerprint"].includes(row.kind) && typeof row.title==="string" && typeof row.prompt==="string");
  } catch {return [];}
}

function toImage(answer){
  const start=answer.search(/<svg(?=[\s>])/i);
  const stop=answer.toLowerCase().lastIndexOf("</svg>");
  if(start<0 || stop<start)throw new Error("SVG");
  const markup=answer.slice(start,stop+6).replace(/^<svg(?=[\s>])([^>]*?)>/i,(tag,attrs)=>
    /\sxmlns\s*=/.test(attrs)?tag:'<svg xmlns="'+SVG_NS+'"'+attrs+'>');
  const parsed=new DOMParser().parseFromString(markup,"image/svg+xml");
  const root=parsed.documentElement;
  if(root.localName!=="svg" || root.namespaceURI!==SVG_NS || parsed.querySelector("parsererror"))throw new Error("SVG");
  for(const node of [...root.querySelectorAll("*")]){
    if(node.namespaceURI!==SVG_NS || /^(script|foreignObject|iframe|a|image|feImage)$/i.test(node.localName))
      node.remove();
  }
  for(const node of [root,...root.querySelectorAll("*")]){
    for(const attr of [...node.attributes]){
      if(/^on/i.test(attr.localName) || (attr.localName==="href" && !attr.value.startsWith("#")))
        node.removeAttributeNode(attr);
    }
  }
  // A data SVG used as an image has scripting and external resource loading disabled.
  return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(root));
}

function asFileName(value,extension){
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_").replace(/[. ]+$/,"").slice(0,85)+extension;
}

function saveText(text,file,type="text/plain"){
  const url=URL.createObjectURL(new Blob([text],{type}));
  const anchor=document.createElement("a");
  anchor.download=file;
  anchor.href=url;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}

function savePng(image,file){
  const scale=Math.min(1600/image.naturalWidth,960/image.naturalHeight);
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
  const link=document.createElement("a");
  link.download=file;
  link.href=canvas.toDataURL("image/png");
  link.click();
}

function createModelChecks({invoke,l,profiles}){
  const by=id=>document.getElementById(id);
  const page=by("modelCheckPage");
  const form=by("checkForm");
  const model=by("checkModel");
  const effort=by("checkEffort");
  const catalogButton=by("checkCatalog");
  const picker=by("checkPreset");
  const name=by("checkName");
  const prompt=by("checkPrompt");
  const accounts=by("checkAccounts");
  const status=by("checkProgress");
  const results=by("checkResults");
  let bank=readBank(),mode="image",running=false,stopping=false,scanning=false,opener=null;
  const runs={image:[],fingerprint:[]};
  const chosen={image:new Set(),fingerprint:new Set()};
  const titles={image:l("图片检测","Image checks"),fingerprint:l("模型指纹","Model fingerprint")};
  const labels={
    imageCheck:titles.image,fingerprintCheck:titles.fingerprint,
    checkModelLabel:l("统一模型","Model"),
    checkEffortLabel:l("推理强度","Reasoning level"),
    checkCatalog:l("读取可用模型","Load available models"),
    checkPresetLabel:l("题库","Questions"),checkNameLabel:l("题目名称","Question title"),
    checkPromptLabel:l("题目内容","Prompt"),checkAccountsLabel:l("参与检测的浏览器环境","Profiles to check"),
    checkStart:l("开始检测","Run checks"),checkStop:l("停止","Stop"),checkClose:l("关闭","Close"),
    checkAll:l("全选","Select all"),checkNone:l("清空选择","Clear selection"),
    checkSave:l("保存到题库","Save question"),checkRemove:l("移除已保存题目","Remove saved question"),
    checkModeltool:l("打开 ModelTool","Open ModelTool"),
  };
  for(const [id,value] of Object.entries(labels)) by(id).textContent=value;
  let previousModel="";
  try{previousModel=localStorage.getItem(MODEL_KEY)||"";}catch{}
  const broadcast=message=>{status.textContent=message;};
  const errorText=error=>typeof error==="string"?error:error?.message;

  function listQuestions(id){
    const rows=bank.filter(row=>row.kind===mode);
    if(mode==="image")rows.unshift({id:BUILTIN,title:l("鹈鹕骑自行车","Pelican on a bicycle"),prompt:DEFAULT_PROMPT});
    picker.replaceChildren(new Option(l("自定义题目","Custom question"),""));
    for(const row of rows)picker.add(new Option(row.title,row.id));
    picker.value=id ?? (mode==="image"?BUILTIN:"");
    const selected=rows.find(row=>row.id===picker.value);
    name.value=selected?.title||"";
    prompt.value=selected?.prompt||"";
    by("checkRemove").disabled=!selected||selected.id===BUILTIN;
  }
  picker.onchange=()=>listQuestions(picker.value);
  by("checkSave").onclick=()=>{
    const title=name.value.trim(),text=prompt.value.trim();
    if(!title || !text){broadcast(l("填写题目名称和内容后再保存。","Enter a title and prompt before saving."));return;}
    const prior=bank.find(row=>row.kind===mode && (row.id===picker.value || row.title===title));
    const question={id:prior?.id||crypto.randomUUID(),title,prompt:text,kind:mode};
    const next=bank.filter(row=>row.id!==question.id).concat(question);
    try{
      localStorage.setItem(BANK_KEY,JSON.stringify(next));
      bank=next;listQuestions(question.id);broadcast(l("已保存到本机题库。","Saved to the local question bank."));
    }catch{broadcast(l("无法保存题库。","Could not save questions."));}
  };
  by("checkRemove").onclick=()=>{
    const next=bank.filter(row=>row.id!==picker.value);
    try{
      localStorage.setItem(BANK_KEY,JSON.stringify(next));
      bank=next;listQuestions();broadcast(l("已移除题目。","Question removed."));
    }catch{broadcast(l("无法更新题库。","Could not update questions."));}
  };

  function renderAccounts(){
    accounts.replaceChildren();
    for(const profile of profiles()){
      const label=document.createElement("label");
      const check=document.createElement("input");
      check.type="checkbox";check.value=profile.id;check.checked=chosen[mode].has(profile.id);
      check.onchange=()=>{
        if(check.checked)chosen[mode].add(profile.id);
        else chosen[mode].delete(profile.id);
        clearCatalog();
      };
      label.append(check,document.createTextNode([profile.savedName,profile.name].filter(Boolean).join(" · ")));
      accounts.append(label);
    }
    if(!accounts.children.length)accounts.textContent=l("没有可检测的环境。请先创建环境并登录。","Create a browser profile and sign in first.");
  }
  by("checkAll").onclick=()=>{
    chosen[mode]=new Set(profiles().map(profile=>profile.id));
    renderAccounts();clearCatalog();
  };
  by("checkNone").onclick=()=>{chosen[mode].clear();renderAccounts();clearCatalog();};
  function clearCatalog(){
    model.replaceChildren(new Option(l("读取后可选择","Load models first"),""));
    effort.replaceChildren(new Option(l("按网页默认","Use website default"),""));
    effort.disabled=true;
    by("checkStart").disabled=true;
  }
  async function loadOptions(modelName){
    const selected=profiles().filter(profile=>chosen[mode].has(profile.id));
    if(!selected.length){broadcast(l("请先勾选参与检测的环境。","Select profiles first."));return;}
    scanning=true;
    lock(false);
    let common=null;
    try{
      for(let i=0;i<selected.length;i++){
        const profile=selected[i];
        broadcast(l("正在读取选项","Reading options")+" "+(i+1)+"/"+selected.length+" · "+profile.name);
        const args=modelName?["check-catalog",profile.id,modelName]:["check-catalog",profile.id];
        let values;
        try{values=await invoke(...args);}
        catch(error){throw Error(profile.name+" · "+(errorText(error)||l("无法读取选项。","Could not read options.")));}
        if(!Array.isArray(values))throw Error(l("网页没有返回选项。","No options returned."));
        common=common===null?values:common.filter(value=>values.includes(value));
        if(!common.length)break;
      }
      if(modelName){
        effort.replaceChildren(new Option(l("按网页默认","Use website default"),""),...common.map(value=>new Option(value,value)));
        broadcast(common.length?l("已读取所选环境共有的强度。","Shared reasoning levels loaded."):
          l("没有读到通用强度选项，可使用网页默认。","No shared reasoning options were found. The website default is available."));
      }else{
        model.replaceChildren(new Option(l("请选择模型","Choose a model"),""),...common.map(value=>new Option(value,value)));
        if(common.includes(previousModel)) model.value=previousModel;
        else if(common.length===1) model.value=common[0];
        broadcast(common.length?l("已读取所选环境共有的模型。","Shared models loaded."):
          l("所选环境没有共同的可用模型。","The selected profiles have no shared model."));
      }
    }catch(error){
      broadcast(errorText(error)||l("无法读取网页选项。","Could not read website options."));
    }finally{
      scanning=false;lock(false);
    }
    if(!modelName && model.value)await loadOptions(model.value);
  }
  catalogButton.onclick=()=>{clearCatalog();loadOptions();};
  model.onchange=()=>{
    previousModel=model.value;
    effort.replaceChildren(new Option(l("按网页默认","Use website default"),""));
    effort.disabled=true;
    if(model.value) loadOptions(model.value);
    else lock(false);
  };
  by("checkModeltool").onclick=async()=>{
    try{await invoke("modeltool");}
    catch{broadcast(l("无法打开 ModelTool。","Could not open ModelTool."));}
  };

  function button(text,callback){
    const el=document.createElement("button");
    el.type="button";el.textContent=text;el.onclick=callback;
    return el;
  }
  function resultCard(profile){
    const card=document.createElement("article");
    card.className="check-result";
    const heading=document.createElement("h3");
    heading.textContent=[profile.savedName,profile.name].filter(Boolean).join(" · ");
    const content=document.createElement("div");
    content.className="check-output";
    content.textContent=l("排队中","Queued");
    card.append(heading,content);
    return {card,content};
  }

  function renderAnswer(content,result,profile){
    content.replaceChildren();
    const answer=result.answer;
    const heading=document.createElement("p");
    heading.textContent=result.observedModel
      ? l("网页报告模型","Model reported by website")+" · "+result.observedModel
      : l("网页未报告实际模型","Website did not report the actual model");
    const actions=document.createElement("div");
    actions.className="check-actions";
    const label=profile.savedName||profile.name;
    actions.append(
      button(l("复制回答","Copy answer"),async()=>{
        try{await navigator.clipboard.writeText(answer);broadcast(l("回答已复制。","Answer copied."));}
        catch{broadcast(l("未能复制，请展开回答或下载。","Could not copy. Expand or download the answer."));}
      }),
      button(l("下载原回答","Download answer"),()=>saveText(answer,asFileName(label,".txt"))),
    );
    const details=document.createElement("details");
    const summary=document.createElement("summary");
    summary.textContent=l("完整回答","Full response");
    const pre=document.createElement("pre");
    pre.textContent=answer;
    details.append(summary,pre);
    content.append(heading);
    if(mode==="image"){
      try{
        const image=document.createElement("img");
        image.alt=l("模型绘图","Model drawing")+" · "+profile.name;
        const download=button(l("下载 PNG","Download PNG"),()=>{
          try{savePng(image,asFileName(label,".png"));}
          catch{broadcast(l("这张图片无法导出为 PNG。","Could not export this image as PNG."));}
        });
        download.disabled=true;
        image.onload=()=>{download.disabled=false;};
        image.onerror=()=>{image.replaceWith(document.createTextNode(l("SVG 无法预览。","SVG could not be previewed.")));};
        image.src=toImage(answer);
        content.append(image);
        actions.prepend(download);
      }catch{
        content.append(document.createTextNode(l("回答中没有可预览的完整 SVG。","The response has no complete SVG to preview.")));
      }
    }else{
      details.open=true;
    }
    content.append(actions,details);
  }

  function show(kind,trigger){
    if(running || scanning || page.open)return;
    mode=kind;opener=trigger;
    by("checkTitle").textContent=titles[mode];
    by("checkModeltool").hidden=mode!=="fingerprint";
    by("checkHelp").textContent=mode==="image"
      ?l("先勾选账号，再读取共有模型。每个账号的绘图可预览并下载 PNG。","Select profiles, then load shared models. Preview or download each drawing.")
      :l("可打开 ModelTool 复制指纹题。选择账号和同一个模型后，可查看并导出全部回答。","Copy a question from ModelTool. Select profiles and a shared model to collect all answers.");
    listQuestions();renderAccounts();clearCatalog();broadcast("");
    results.replaceChildren(...runs[mode]);
    page.showModal();
  }

  by("imageCheck").onclick=event=>show("image",event.currentTarget);
  by("fingerprintCheck").onclick=event=>show("fingerprint",event.currentTarget);
  by("checkClose").onclick=()=>{if(!running && !scanning)page.close();};
  page.addEventListener("cancel",event=>{if(running || scanning)event.preventDefault();});
  page.addEventListener("close",()=>opener?.focus());

  function lock(isRunning){
    for(const el of form.querySelectorAll("input,textarea,select,button,fieldset"))
      el.disabled=isRunning||scanning;
    effort.disabled=isRunning||scanning||effort.options.length<2;
    by("checkStart").disabled=scanning||!model.value;
    by("checkRemove").disabled=isRunning||scanning||!picker.value||picker.value===BUILTIN;
    by("checkStart").hidden=isRunning;
    by("checkStop").hidden=!isRunning;
    by("checkStop").disabled=false;
    for(const id of ["checkClose","imageCheck","fingerprintCheck"]) by(id).disabled=isRunning||scanning;
  }

  by("checkStop").onclick=async()=>{
    stopping=true;
    by("checkStop").disabled=true;
    broadcast(l("正在停止。已完成的结果会保留。","Stopping. Completed results are kept."));
    try{await invoke("check-cancel");}
    catch{broadcast(l("无法立即停止，当前账号结束后不再启动下一项。","Could not cancel promptly. No more profiles will start."));}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(running||scanning)return;
    const selected=profiles().filter(profile=>chosen[mode].has(profile.id));
    const draft={model:model.value,effort:effort.value,prompt:prompt.value.trim()};
    if(!selected.length){broadcast(l("请至少勾选一个浏览器环境。","Select at least one profile."));return;}
    if(!draft.model || !draft.prompt){broadcast(l("请填写模型和题目。","Enter a model and prompt."));return;}
    if(mode==="image"){
      draft.prompt+="\n\n输出时请在一个代码块中包含完整且自包含的 SVG（可以嵌在 HTML 里），并让 SVG 不依赖脚本就能显示第一帧。";
    }
    try{localStorage.setItem(MODEL_KEY,draft.model);}catch{}
    running=true;stopping=false;lock(true);
    const group=document.createElement("section");
    group.className="check-run";
    const title=document.createElement("h2");
    title.textContent=[name.value.trim()||l("自定义题目","Custom question"),draft.model,draft.effort].filter(Boolean).join(" · ");
    const grid=document.createElement("div");
    grid.className="check-results-grid";
    const cards=selected.map(profile=>resultCard(profile));
    grid.append(...cards.map(item=>item.card));
    const entries=[];
    const head=document.createElement("div");
    head.className="check-header";
    head.append(title);
    if(mode==="fingerprint"){
      const exportAll=button(l("下载本轮全部回答","Download all responses"),()=>{
        saveText(JSON.stringify({model:draft.model,effort:draft.effort,prompt:draft.prompt,results:entries},null,2),
          "model-fingerprint-results.json","application/json");
      });
      head.append(exportAll);
    }
    group.append(head,grid);
    runs[mode].unshift(group);
    results.prepend(group);
    let complete=0,failed=0;
    try{
      for(let i=0;i<selected.length;i++){
        const profile=selected[i],content=cards[i].content;
        if(stopping){
          content.textContent=l("已停止","Stopped");
          entries.push({profile:profile.name,status:"stopped"});
          continue;
        }
        content.textContent=l("检测中","Running");
        broadcast(l("检测中","Running")+" "+(i+1)+"/"+selected.length+" · "+profile.name);
        try{
          const result=await invoke("check-account",profile.id,draft);
          renderAnswer(content,result,profile);
          entries.push({profile:profile.name,status:"complete",...result});
          complete++;
        }catch(error){
          content.textContent=errorText(error)||l("检测失败","Check failed");
          entries.push({profile:profile.name,status:"failed",error:content.textContent});
          failed++;
        }
      }
    }finally{
      running=false;lock(false);
      broadcast((stopping?l("已停止","Stopped"):l("检测结束","Checks finished"))+" · "+
        l("收到 "+complete+" / "+selected.length+" 份回答，"+failed+" 项未返回。",complete+" / "+selected.length+" responses, "+failed+" without a response."));
    }
  };
}

function savedProfiles(){
  try{
    return JSON.parse(localStorage.getItem("capy.browser.v1")||"[]")
      .filter(profile=>profile && typeof profile.id==="string" && typeof profile.name==="string" && !profile.archived);
  }catch{return [];}
}

const api=window.codexAuth;
if(api?.platform==="win32" && api.modelCheck){
  for(const id of ["imageCheck","fingerprintCheck"])document.getElementById(id).hidden=false;
  createModelChecks({
    invoke:(...args)=>api.modelCheck(...args),
    l:(zh,en)=>document.documentElement.lang==="en"?en:zh,
    profiles:savedProfiles,
  });
}
