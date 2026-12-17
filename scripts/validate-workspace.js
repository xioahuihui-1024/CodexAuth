const assert = require("node:assert/strict");
const {fixture} = require("./browser-fixture");

async function test() {
  const {page,errors,close}=await fixture(1040,720,`
    const live=[];
    let auth=false, address="https://chatgpt.com/";
    window.finish=()=>{auth="done";};
    window.__TAURI_INTERNALS__={invoke:async (_, {op,args})=>{
      if(op!=="workspace:action") throw Error("Unexpected command");
      const [action,id]=args;
      if(action==="authorize") {
        if(id!==live.at(-1)) throw Error("Wrong profile");
        auth=true;
        return {state:"starting"};
      }
      if(action==="auth-status") return auth==="done"?{state:"done"}:{state:"waiting",};
      if(action==="cancel-auth"){auth=false;return {state:"cancelled"};}
      if(action==="navigate") address=id;
      if(action==="open") {
        if(live.includes(id)) live.splice(live.indexOf(id),1);
        live.push(id);
        if(live.length>2) live.shift();
      }
      if(action==="pause") live.length=0;
      return {id:live.at(-1),live:[...live],address,host:live.length?"chatgpt.com":null,authorizing:!!auth};
    }};
  `);
  try {
    // Cold Chromium startup on hosted runners can exceed the interaction timeout.
    page.setDefaultNavigationTimeout(30000);
    page.setDefaultTimeout(3500);
    await page.goto("https://ui.test/workspace.html");
    for (const name of ["个人开发","团队协作","文档整理"]) {
      await page.click("#add");
      await page.fill("#alias",name);
      await page.click("#save");
      assert.equal(await page.innerText("#current"),name);
    }
    assert.equal(await page.innerText("#live"),"已打开 2 / 2");
    await page.click("#pause");
    await page.waitForSelector("#welcome");
    if(process.env.CAPY_PREVIEW) await page.screenshot({path:process.env.CAPY_PREVIEW});
    await page.reload();
    await page.click("#resume");
    assert.equal(await page.innerText("#current"),"文档整理");
    await page.fill("#find","团队");
    assert.equal(await page.locator(".entry").count(),1);
    await page.click(".select");
    assert.equal(await page.innerText("#current"),"团队协作");
    await page.click(".edit");
    await page.fill("#alias","协作空间");
    await page.click("#save");
    assert.equal(await page.innerText("#current"),"协作空间");
    await page.click("#pause");
    await page.locator(".edit").first().click();
    await page.click("#archive");
    assert.equal(await page.locator(".entry").count(),2);
    await page.click("#archives");
    await page.click(".select");
    assert.equal(await page.locator(".entry").count(),3);
    await page.click("#batch");
    await page.evaluate(()=>{
      const data=new DataTransfer();
      data.setData("text/plain","Design----\nDesign\nexample@example.com\n售后群：123\nblocked----not-valid----example\n");
      document.querySelector("#input").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,cancelable:true}));
    });
    assert.doesNotMatch(await page.inputValue("#input"),/not-valid|售后群/);
    assert.equal(await page.locator("#preview span").count(),2);
    await page.click("#create");
    assert.equal(await page.locator(".entry").count(),5);
    assert.equal(await page.innerText("#live"),"已打开 0 / 2");
    await page.locator(".select").first().click();
    await page.click("#batch");
    await page.fill("#input",Array.from({length:18},(_,i)=>"Sample "+i).join("\n"));
    assert.equal(await page.locator("#preview span").count(),18);
    await page.click("#create");
    assert.equal(await page.locator(".entry").count(),23);
    assert.equal(await page.innerText("#live"),"已打开 1 / 2");
    await page.fill("#url","example.com/docs");
    await page.press("#url","Enter");
    assert.equal(await page.inputValue("#url"),"https://example.com/docs");
    await page.click("#authorize");
    assert.match(await page.textContent("#progress"),/确认授权/);
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),true);
    await page.click("#stop");
    assert.equal(await page.locator("#verification").isVisible(),false);
    await page.click("#authorize");
    await page.evaluate(()=>window.finish());
    await page.waitForSelector("#verification",{state:"hidden"});
    assert.match(await page.innerText("#notice"),/已保存/);
    assert.equal(await page.locator("#verification").isVisible(),false);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/TEST-ONLY|not-valid|售后群/);
    await page.evaluate(()=>localStorage.setItem("codexauth.language","en"));
    await page.setViewportSize({width:850,height:580});
    await page.reload();
    assert.equal(await page.innerText("#add b"),"New profile");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(errors,[]);
    console.log("Workspace passed: create, switch, resume, search, rename, archive, restore, batch preview and browser consent.");
  } finally { await close(); }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
