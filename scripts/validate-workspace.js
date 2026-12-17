const assert = require("node:assert/strict");
const {fixture} = require("./browser-fixture");

async function test() {
  const {page,errors,close}=await fixture(1040,720,`
    const live=[];
    window.__TAURI_INTERNALS__={invoke:async (_, {op,args})=>{
      if(op!=="workspace:action") throw Error("Unexpected command");
      const [action,id]=args;
      if(action==="open") {
        if(live.includes(id)) live.splice(live.indexOf(id),1);
        live.push(id);
        if(live.length>2) live.shift();
      }
      if(action==="pause") live.length=0;
      return {id:live.at(-1),live:[...live],host:live.length?"chatgpt.com":null};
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
    await page.evaluate(()=>localStorage.setItem("codexauth.language","en"));
    await page.setViewportSize({width:850,height:580});
    await page.reload();
    assert.equal(await page.innerText("#add b"),"New profile");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(errors,[]);
    console.log("Workspace passed: create, switch, resume, search, rename, archive and restore.");
  } finally { await close(); }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
