const assert = require("node:assert/strict");
const {fixture} = require("./browser-fixture");

async function test() {
  const {page,errors,close}=await fixture(1040,720,`
    const live=[];
    let auth=false, address="https://chatgpt.com/";
    let recipe=null, recipeTicks=0;
    window.__recipeStopRequested=false;
    window.finish=()=>{auth="done";};
    window.__TAURI_INTERNALS__={invoke:async (_, {op,args})=>{
      if(op!=="workspace:action") throw Error("Unexpected command");
      const [action,id]=args;
      if(action==="recipe-start"){
        window.__lastRecipeRaw=id;
        if(typeof id!=="string" || !id || id.includes("INVALID")) throw Error("第 1 行格式错误：应为 email----password----totp_secret。");
        live.length=0; auth=false; address="https://chatgpt.com/"; recipeTicks=0; window.__recipeStopRequested=false;
        const desktop={ok:true,changed:false,efforts:["low","medium","high","xhigh","persistent","max","ultra"]};
        recipe={active:true,outcome:"running",total:2,completed:0,success:0,failed:0,current:{email:"first@example.com",message:"正在打开登录页面…"},message:"准备自动登录…",results:[],desktop};
        return recipe;
      }
      if(action==="recipe-status"){
        if(!recipe) throw Error("no recipe");
        recipeTicks++;
        if(window.__recipeStopRequested){
          recipe={...recipe,active:false,outcome:"stopped",message:"已停止自动登录。",current:null};
          return recipe;
        }
        if(recipeTicks<3) return recipe;
        if(recipeTicks===3) return {...recipe,completed:1,success:1,current:{email:"second@example.com",message:"正在核验账户…"}};
        recipe={...recipe,active:false,outcome:"completed",completed:2,success:1,failed:1,current:null,message:"自动登录完成：成功 1 个，失败 1 个。",
          results:[
            {email:"first@example.com",ok:true,error:"",config:{ok:true,email:"first@example.com",device:{ok:true,enabled:true,http:200,error:""},age:{ok:true,status:"under_18",verified:false,canVerify:true,http:200,error:""},emailChange:{ok:true,eligible:true,type:"password",http:200,error:""}}},
            {email:"second@example.com",ok:false,error:"TOTP 验证码多次未通过或已过期。",config:null}
          ]};
        return recipe;
      }
      if(action==="recipe-stop"){
        window.__recipeStopRequested=true;
        if(recipe) recipe={...recipe,message:"正在停止自动登录…"};
        return recipe;
      }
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

    // Built-in login recipe: invalid input stays in the setup view.
    await page.click("#auto");
    await page.waitForSelector("#recipePage",{state:"visible"});
    assert.equal(await page.locator("#recipeSetup").isVisible(),true);
    await page.fill("#recipeInput","INVALID");
    await page.click("#recipeRun");
    await page.waitForFunction(()=>document.querySelector("#recipeHint").textContent.includes("格式错误"));
    assert.equal(await page.locator("#recipePage").isVisible(),true);

    const recipePass="recipe-pass-SENTINEL";
    const recipeRows="first@example.com----"+recipePass+"----JBSWY3DPEHPK3PXP\nsecond@example.com----pw2----GEZDGNBVGY3TQOJQ";
    await page.fill("#recipeInput",recipeRows);
    await page.click("#recipeRun");
    await page.waitForSelector("#recipeStatus",{state:"visible"});
    assert.equal(await page.locator("#recipePage").isVisible(),false);
    assert.match(await page.innerText("#recipeProgress"),/first@example\.com/);
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),true);
    assert.equal(await page.locator("#recipeInput").inputValue(),"");
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/recipe-pass-SENTINEL|JBSWY3DPEHPK3PXP/);
    await page.waitForSelector("#recipeReport",{state:"visible",timeout:8000});
    assert.match(await page.innerText("#recipeReportMessage"),/自动登录已完成/);
    assert.match(await page.innerText("#recipeReportMessage"),/成功 1 个，失败 1 个/);
    assert.equal(await page.locator(".recipe-result").count(),2);
    const report=await page.innerText("#recipeResults");
    for(const text of ["first@example.com","second@example.com","设备代码登录：已开启","年龄：未满 18 岁","Persona","邮箱：当前可更换","方式：password","TOTP 验证码多次未通过"]) assert.ok(report.includes(text),text);
    assert.match(await page.innerText("#recipeDesktop"),/Persistent/);
    assert.equal(await page.locator("#recipeStatus").isVisible(),false);
    assert.equal(await page.evaluate(()=>window.__lastRecipeRaw.includes("SENTINEL")),true);
    await page.click("#recipeDone");
    await page.waitForSelector("#welcome",{state:"visible"});
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),false);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/recipe-pass-SENTINEL|JBSWY3DPEHPK3PXP/);

    // Stopping ends at a report instead of leaving the shell locked.
    await page.click("#auto");
    await page.waitForSelector("#recipePage",{state:"visible"});
    await page.fill("#recipeInput","first@example.com----pw----JBSWY3DPEHPK3PXP\nsecond@example.com----pw2----GEZDGNBVGY3TQOJQ");
    await page.click("#recipeRun");
    await page.waitForSelector("#recipeStatus",{state:"visible"});
    await page.click("#recipeStop");
    await page.waitForSelector("#recipeReport",{state:"visible",timeout:8000});
    assert.match(await page.innerText("#recipeReportMessage"),/自动登录已停止/);
    await page.click("#recipeDone");
    await page.waitForSelector("#welcome",{state:"visible"});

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
