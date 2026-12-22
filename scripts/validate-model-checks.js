const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./browser-fixture");

async function testPanel() {
  const { page, errors, close } = await fixture(1020,720,`
    localStorage.setItem("capy.browser.v1",JSON.stringify([
      {id:"00000000-0000-4000-8000-000000000001",name:"Example A"},
      {id:"00000000-0000-4000-8000-000000000002",name:"Example B"},
      {id:"00000000-0000-4000-8000-000000000003",name:"Archived",archived:true}
    ]));
    window.checks=[];
    window.modeltoolOpened=false;
    window.codexAuth={platform:"win32",getVersion:async ()=>"0.3.25",modelCheck:async (...args)=>{
      const [action,id,test]=args;
      if(action==="check-catalog"){
        if(test==="Model Q") return ["High","Standard"];
        return ["Model Q"];
      }
      if(action==="check-account"){
        window.checks.push({id,test});
        if(test.prompt.includes("SVG"))return {
          answer:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="72"><rect width="120" height="72" fill="teal"/><script>parent.unsafe=true</script></svg>',
          observedModel:"mock-model"
        };
        return {answer:"11, 17, 23",observedModel:null};
      }
      if(action==="modeltool")window.modeltoolOpened=true;
      return action==="profile-summary"?[]:{live:[]};
    }};
  `);
  try {
    await page.route("https://ui.test/app.mjs",route=>route.fulfill({body:"",contentType:"text/javascript"}));
    await page.goto("https://ui.test/index.html");
    await page.click("#imageCheck");
    assert.equal(await page.locator("#checkAccounts input").count(),2);
    assert.match(await page.inputValue("#checkPrompt"),/鹈鹕.*SVG|SVG.*鹈鹕/);

    await page.fill("#checkName","自定义 SVG");
    await page.fill("#checkPrompt","使用 SVG 画一只猫");
    await page.click("#checkSave");
    await page.click("#checkAll");
    await page.click("#checkCatalog");
    await page.selectOption("#checkEffort","High");
    assert.equal(await page.inputValue("#checkModel"),"Model Q");
    await page.click("#checkStart");
    await page.waitForFunction(()=>document.querySelectorAll(".check-result img").length===2);
    const sent=await page.evaluate(()=>window.checks);
    assert.equal(sent.length,2);
    assert.ok(sent.every(entry=>entry.test.model==="Model Q" && entry.test.effort==="High" && entry.test.prompt.startsWith("使用 SVG 画一只猫") && entry.test.prompt===sent[0].test.prompt));
    assert.notEqual(sent[0].id,sent[1].id);
    const firstPng=page.getByRole("button",{name:"下载 PNG"}).first();
    const [download] = await Promise.all([page.waitForEvent("download"),firstPng.click()]);
    assert.match(download.suggestedFilename(),/Example A\.png$/);
    assert.equal(await page.evaluate(()=>window.unsafe),undefined);
    await page.click("#checkClose");
    await page.click("#fingerprintCheck");
    await page.click("#checkModeltool");
    assert.equal(await page.evaluate(()=>window.modeltoolOpened),true);
    await page.fill("#checkName","指纹题一");
    await page.fill("#checkPrompt","输出三个数字");
    await page.click("#checkSave");
    await page.click("#checkAll");
    await page.click("#checkCatalog");
    await page.waitForFunction(()=>!document.getElementById("checkStart").disabled);
    await page.click("#checkStart");
    await page.waitForFunction(()=>document.querySelectorAll("details[open] pre").length===2);
    assert.deepEqual(await page.locator(".check-result pre").allTextContents(),["11, 17, 23","11, 17, 23"]);
    const [ods] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button",{name:"下载本轮全部回答"}).click()
    ]);
    assert.equal(ods.suggestedFilename(),"model-fingerprint-results.json");
    const bundle=JSON.parse(fs.readFileSync(await ods.path(),"utf8"));
    assert.equal(bundle.results.length,2);
    await page.click("#checkClose");
    await page.click("#imageCheck");
    assert.equal(await page.locator(".check-result img").count(),2);
    assert.match(await page.locator("#checkPreset").textContent(),/自定义 SVG/);
    await page.click("#checkClose");
    assert.ok(await page.isHidden("#modelCheckPage"));
    assert.deepEqual(errors,[]);
  } finally {
    await close();
  }
}

async function testAgent() {
  const {page, close}=await fixture(1000,650);
  const agent=fs.readFileSync(path.join(__dirname,"../src-tauri/src/check_agent.js"),"utf8");
  const html=`<!doctype html>
    <button data-testid="accounts-profile-button">Profile</button>
    <button data-testid="model-switcher-dropdown-button" onclick="document.getElementById('models').hidden=false">Default model</button>
    <div id="models" role="menu" hidden>
      <button role="menuitem" onclick="document.querySelector('[data-testid=model-switcher-dropdown-button]').innerText=this.innerText;this.parentNode.hidden=true">Model Q</button>
    </div>
    <textarea id="prompt-textarea"></textarea>
    <button data-testid="send-button" onclick="submit()">Send</button>
    <script>
      window.submissions=0;
      function submit(){
        window.submissions++;
        document.getElementById("prompt-textarea").insertAdjacentHTML("beforebegin",'<div data-message-author-role="user"></div><div data-message-author-role="assistant" data-message-model-slug="mock-q"><div class="markdown">11, 17, 23</div></div>');
        document.querySelector('[data-message-author-role=user]').innerText=document.getElementById("prompt-textarea").value;
        history.pushState({},"","/c/demo");
      }
    </script>`;
  try {
    await page.route("**/*",route=>route.request().isNavigationRequest()?route.fulfill({contentType:"text/html",body:html}):route.fulfill({status:204}));
    await page.goto("https://chatgpt.com/");
    const run=(model,prompt,pollOnly=false,catalog=false)=>page.evaluate("("+agent+")("+JSON.stringify({model,prompt,pollOnly,catalog})+")");
    assert.equal((await run("","",false,true)).state,"wait");
    assert.deepEqual(await run("","",false,true),{state:"catalog",choices:["Model Q"]});
    assert.equal(await page.evaluate(()=>window.submissions),0);
    await page.reload();
    assert.equal((await run("Missing","test")).state,"wait");
    assert.equal((await run("Missing","test")).state,"model-missing");
    assert.equal(await page.evaluate(()=>window.submissions),0);
    await page.reload();
    assert.equal((await run("Model Q","test")).state,"wait");
    assert.equal((await run("Model Q","test")).state,"wait");
    assert.equal((await run("Model Q","test")).state,"wait");
    assert.equal((await run("Model Q","test")).state,"sent");
    assert.equal((await run("Model Q","test",true)).state,"sent");
    await page.evaluate(()=>{globalThis.__capyModelCheck.stableSince-=4000;});
    const output=await run("Model Q","test",true);
    assert.deepEqual(output,{state:"done",answer:"11, 17, 23",model:"mock-q"});
    assert.equal(await page.evaluate(()=>window.submissions),1);
    await page.goto("https://example.test/");
    assert.equal((await run("Model Q","test")).state,"sign-in");
  } finally {
    await close();
  }
}

Promise.all([testPanel(),testAgent()]).then(()=>{
  console.log("Model checks passed: shared model, custom questions, PNG export, fingerprint replies, no model fallback, and one submission per test.");
}).catch(error=>{console.error(error);process.exitCode=1;});
