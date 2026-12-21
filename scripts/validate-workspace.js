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
      const [action,id,profileMap]=args;
      if(action==="credential-code")return {code:"012345",remaining:29};
      if(action==="profile-summary")return [{email:"first@example.com",plan:"plus",until:new Date(Date.now()+864000000).toISOString()}];
      if(action==="credentials-list"){
        return {credentials:[
          {email:"first@example.com",password:"stored-pass-1",totpSecret:"JBSWY3DPEHPK3PXP"},
          {email:"second@example.com",password:"stored-pass-2",totpSecret:"GEZDGNBVGY3TQOJQ"}
        ]};
      }
      if(action==="recipe-start"){
        window.__lastRecipeRaw=id;
        window.__lastRecipeProfiles=profileMap;
        if(typeof id!=="string" || !id || id.includes("INVALID")) throw Error("第 1 行格式错误：应为 email----password----totp_secret。");
        live.length=0; auth=false; address="https://chatgpt.com/"; recipeTicks=0; window.__recipeStopRequested=false;
        const desktop={ok:true,changed:false,efforts:["low","medium","high","xhigh","persistent","max","ultra"]};
        recipe={active:true,outcome:"running",total:3,completed:0,success:0,failed:0,current:{email:"first@example.com",message:"正在打开登录页面…"},message:"准备自动登录…",results:[],desktop,totp:{code:"123456",remaining:17}};
        return recipe;
      }
      if(action==="external-login"){window.openedBrowser=id;return null;}
      if(action==="recipe-reopen"){
        window.reopened=id;
        return null;
      }
      if(action==="phone-choice"){
        window.__choices.push([id,profileMap]);
        return recipe;
      }
      if(action==="recipe-status"){
        if(!recipe) throw Error("no recipe");
        recipeTicks++;
        if(window.__recipeStopRequested){
          recipe={...recipe,active:false,outcome:"stopped",message:"已停止自动登录。",current:null};
          return recipe;
        }
        window.__choices ||= [];
        if(window.__choices.length<2)return {...recipe,phoneChoice:{id:"choice"+window.__choices.length,seconds:15}};
        if(!window.reopened){recipeTicks=2;return {...recipe,manualAuthorization:"request1"};}
        if(recipeTicks<3) return recipe;
        if(recipeTicks===3) return {...recipe,completed:1,success:1,current:{email:"second@example.com",message:"正在核验账户…"}};
        if(recipeTicks===4) return {...recipe,completed:2,success:1,failed:1,current:{email:"third@example.com",message:"正在打开专属浏览器环境…"},
          results:[
            {email:"first@example.com",ok:true,error:""},
            {email:"second@example.com",ok:false,error:"TOTP 验证码多次未通过或已过期。",config:null}
          ]};
        recipe={...recipe,active:false,outcome:"completed",completed:3,success:2,failed:1,current:null,message:"自动登录完成：成功 2 个，失败 1 个。",
          results:[
            {email:"first@example.com",ok:true,error:"",config:{ok:true,email:"first@example.com",device:{ok:true,enabled:true,http:200,error:""},phone:{ok:true,bound:true,http:200,error:""},age:{ok:true,status:"under_18",verified:false,canVerify:true,http:200,error:""},emailChange:{ok:true,eligible:true,type:"password",http:200,error:""}}},
            {email:"second@example.com",ok:false,error:"TOTP 验证码多次未通过或已过期。",config:null},
            {email:"third@example.com",ok:true,error:"",loginOnly:true}
          ]};
        return recipe;
      }
      if(action==="recipe-stop"){
        window.__recipeStopRequested=true;
        if(recipe) recipe={...recipe,message:"正在停止自动登录…"};
        return recipe;
      }
      if(action==="delete"){
        if(live.includes(id)) throw Error("请先点击全部休眠，再删除。");
        window.__lastDeleted=id;
        return {deleted:true,live:[...live]};
      }
      if(action==="authorize") {
        if(id!==live.at(-1)) throw Error("Wrong profile");
        auth=true;
        return {state:"starting"};
      }
      if(action==="auth-status"){
        if(window.statusFailure)throw Error("temporary");
        if(window.expired)return {state:"expired"};
        return auth==="done"?{state:"done"}:{state:"waiting",seconds:241};
      }
      if(action==="cancel-auth"){auth=false;return {state:"cancelled"};}
      if(action==="navigate") address=id;
      if(action==="zoom") window.pageZoom=id;
      if(action==="stop-loading") window.pageLoading=false;
      if(action==="downloads" || action==="print-page") window.lastPageTool=action;
      if(action==="open") {
        if(live.includes(id)) live.splice(live.indexOf(id),1);
        live.push(id);
        if(live.length>2) live.shift();
      }
      if(action==="pause") live.length=0;
      return {id:live.at(-1),live:[...live],address,host:live.length?"chatgpt.com":null,authorizing:!!auth,zoom:window.pageZoom || 100,loading:!!window.pageLoading};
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
    assert.equal(await page.locator("#auto").count(),0);
    assert.equal(await page.locator("#batch").count(),1);
    await page.locator(".entry .select").first().click();
    await page.waitForFunction(()=>document.getElementById("current").textContent.length>0);
    await page.fill("#url","example.com/docs");
    await page.press("#url","Enter");
    assert.equal(await page.inputValue("#url"),"https://example.com/docs");
    await page.setViewportSize({width:850,height:580});
    assert.ok((await page.locator("#url").boundingBox()).width>90);
    assert.ok((await page.locator("#pause").boundingBox()).x+(await page.locator("#pause").boundingBox()).width<=850);
    await page.evaluate(()=>window.pageLoading=true);
    await page.click("#stop-loading");
    await page.waitForSelector("#reload");
    await page.setViewportSize({width:1180,height:800});
    await page.selectOption("#zoom","125");
    await page.waitForFunction(()=>window.pageZoom===125);
    await page.click("#downloads");
    await page.waitForFunction(()=>window.lastPageTool==="downloads");
    await page.click("#print-page");
    await page.waitForFunction(()=>window.lastPageTool==="print-page");
    await page.click("#authorize");
    assert.match(await page.textContent("#progress"),/确认授权/);
    assert.ok(await page.isDisabled("#downloads"));
    assert.ok(await page.isDisabled("#zoom"));
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),true);
    assert.match(await page.textContent("#progress"),/241/);
    await page.click("#externalLogin");
    assert.equal(await page.evaluate(()=>window.openedBrowser),await page.evaluate(()=>JSON.parse(localStorage.getItem("capy.browser.v1")).find(p=>p.name===document.getElementById("current").textContent).id));
    await page.evaluate(()=>{window.statusFailure=true;});
    await page.waitForFunction(()=>document.getElementById("progress").textContent.includes("重试"));
    assert.ok(await page.isVisible("#verification"));
    await page.evaluate(()=>{window.statusFailure=false;});
    await page.waitForFunction(()=>document.getElementById("progress").textContent.includes("确认授权"));
    await page.evaluate(()=>{window.expired=true;});
    await page.waitForSelector("#verification",{state:"hidden"});
    assert.match(await page.innerText("#notice"),/超时.*页面已保留/);
    await page.evaluate(()=>{window.expired=false;});
    await page.click("#authorize");
    await page.click("#stop");
    assert.equal(await page.locator("#verification").isVisible(),false);
    await page.click("#authorize");
    await page.evaluate(()=>window.finish());
    await page.waitForSelector("#verification",{state:"hidden"});
    assert.match(await page.innerText("#notice"),/已保存/);
    assert.equal(await page.locator("#verification").isVisible(),false);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/TEST-ONLY|not-valid|售后群/);

    await page.click("#vault");
    await page.waitForSelector(".credential-entry");
    assert.equal(await page.isVisible("#recipeInput"),false);
    assert.equal(await page.locator(".credential-entry[open]").count(),0);
    await page.fill("#vaultSearch","SECOND@");
    assert.equal(await page.locator(".credential-entry:visible").count(),1);
    await page.fill("#vaultSearch","missing");
    assert.equal(await page.isVisible("#vaultEmpty"),true);
    await page.click("#recipeDismiss");
    assert.equal(await page.locator(".credential-entry").count(),0);
    // The single batch-import entry creates one profile per account and runs the recipe.
    await page.click("#batch");
    await page.waitForSelector("#recipePage",{state:"visible"});
    assert.equal(await page.locator("#recipeSetup").isVisible(),true);
    await page.click("#credentialPanel > summary");
    await page.waitForSelector(".credential-entry");
    await page.locator(".credential-entry summary").first().click();
    await page.locator(".credential-entry > summary").nth(1).click();
    assert.equal(await page.locator(".credential-entry code:visible").count(),0);
    for(const label of await page.locator(".credential-entry details > summary").all())await label.click();
    await page.waitForFunction(()=>document.querySelector(".current-otp")?.textContent.includes("012345"));
    const savedCredentialView=await page.innerText("#credentialList");
    for(const text of ["first@example.com","second@example.com","stored-pass-1","stored-pass-2","JBSWY3DPEHPK3PXP"]) assert.ok(savedCredentialView.includes(text),text);
    await page.fill("#recipeInput","INVALID");
    await page.click("#recipeRun");
    await page.waitForFunction(()=>document.querySelector("#recipeHint").textContent.includes("格式错误"));
    assert.equal(await page.locator("#recipePage").isVisible(),true);

    const recipePass="recipe-pass-SENTINEL";
    const recipeRows="first@example.com----"+recipePass+"----JBSWY3DPEHPK3PXP\nsecond@example.com----pw2----GEZDGNBVGY3TQOJQ\nthird@example.com----pw3----GEZDGNBVGY3TQOJQ";
    await page.fill("#recipeInput",recipeRows);
    await page.click("#recipeRun");
    await page.waitForSelector("#recipeStatus",{state:"visible"});
    assert.equal(await page.locator("#recipePage").isVisible(),false);
    assert.match(await page.innerText("#recipeProgress"),/first@example\.com/);
    assert.match(await page.innerText("#recipeProgress"),/2FA 验证码：123456/);
    await page.waitForSelector("#phoneChoice");
    assert.equal(await page.innerText("#phoneSkip"),"跳过（15 秒）");
    assert.equal(await page.innerText("#phoneContinue"),"继续登录");
    assert.equal(await page.innerText("#phoneRetry"),"重新检查");
    await page.click("#phoneRetry");
    await page.click("#phoneContinue");
    assert.deepEqual(await page.evaluate(()=>window.__choices),[["choice0","retry"],["choice1","continue"]]);
    assert.equal(await page.innerText("#recipeStop"),"停止自动任务");
    await page.click("#externalManual");
    assert.equal(await page.evaluate(()=>window.openedBrowser),"request1");
    await page.click("#reopenAuth");
    assert.equal(await page.evaluate(()=>window.reopened),"request1");
    assert.equal(await page.locator(".avatar img[src*='provider-codex']").count(),0);
    await page.waitForFunction(()=>{
      const failed=document.querySelector("#recipeFailed");
      return failed && !failed.hidden && failed.textContent.includes("second@example.com") && failed.textContent.includes("TOTP 验证码多次未通过");
    });
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),true);
    assert.equal(await page.locator("#recipeInput").inputValue(),"");
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/recipe-pass-SENTINEL|JBSWY3DPEHPK3PXP/);
    const started=await page.evaluate(()=>({
      mapping:window.__lastRecipeProfiles,
      stored:JSON.parse(localStorage.getItem("capy.browser.v1")||"[]")
    }));
    assert.deepEqual(started.mapping.map(row=>row.email),["first@example.com","second@example.com","third@example.com"]);
    assert.equal(new Set(started.mapping.map(row=>row.id)).size,3);
    assert.equal(started.stored.length,6);
    for(const row of started.mapping){
      const profile=started.stored.find(profile=>profile.id===row.id);
      assert.ok(profile,row.email);
      assert.equal(profile.name,row.email);
    }
    await page.waitForSelector("#recipeReport",{state:"visible",timeout:8000});
    assert.match(await page.innerText("#recipeReportMessage"),/自动登录已完成/);
    assert.match(await page.innerText("#recipeReportMessage"),/成功 2 个，失败 1 个/);
    assert.equal(await page.locator(".recipe-result").count(),3);
    const report=await page.innerText("#recipeResults");
    for(const text of ["first@example.com","second@example.com","third@example.com","手机号：已绑定","设备代码登录：已开启","年龄：未满 18 岁","Persona","邮箱：当前可更换","方式：password","TOTP 验证码多次未通过","仅登录专属浏览器环境","未重新授权或切换登录"]) assert.ok(report.includes(text),text);
    assert.match(await page.innerText("#recipeDesktop"),/Persistent/);
    assert.equal(await page.locator("#recipeStatus").isVisible(),false);
    assert.equal(await page.evaluate(()=>window.__lastRecipeRaw.includes("SENTINEL")),true);
    await page.click("#recipeDone");
    await page.waitForSelector("#welcome",{state:"visible"});
    assert.equal(await page.evaluate(()=>document.querySelector("#list").inert),false);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/recipe-pass-SENTINEL|JBSWY3DPEHPK3PXP/);
    assert.equal(await page.locator(".entry").count(),6);
    const firstRecipeIds=started.mapping.map(row=>row.id);

    // Stopping ends at a report instead of leaving the shell locked.
    await page.click("#batch");
    await page.waitForSelector("#recipePage",{state:"visible"});
    await page.fill("#recipeInput",recipeRows);
    await page.click("#recipeRun");
    await page.waitForSelector("#recipeStatus",{state:"visible"});
    await page.click("#recipeStop");
    await page.waitForSelector("#recipeReport",{state:"visible",timeout:8000});
    assert.match(await page.innerText("#recipeReportMessage"),/自动登录已停止/);
    await page.click("#recipeDone");
    await page.waitForSelector("#welcome",{state:"visible"});
    const afterStop=await page.evaluate(()=>({
      mapping:window.__lastRecipeProfiles,
      stored:JSON.parse(localStorage.getItem("capy.browser.v1")||"[]")
    }));
    assert.equal(afterStop.stored.length,6);
    assert.deepEqual(afterStop.mapping.map(row=>row.id),firstRecipeIds);

    // A browser profile can be removed together with its browsing data.
    const deletingId=afterStop.mapping[0].id;
    const target=page.locator('#list .entry:has(b[title="first@example.com"])');
    assert.equal(await target.count(),1);
    await target.locator(".edit").click();
    await page.click("#delete");
    assert.equal(await page.locator("#delete").innerText(),"再点一次确认删除");
    await page.click("#delete");
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem("capy.browser.v1")||"[]").every(profile=>profile.name!=="first@example.com"));
    assert.equal(await page.evaluate(()=>window.__lastDeleted),deletingId);
    assert.match(await page.innerText("#notice"),/已删除环境及网页数据/);
    assert.equal(await page.locator(".entry").count(),5);

    await page.evaluate(()=>localStorage.setItem("codexauth.language","en"));
    await page.setViewportSize({width:850,height:580});
    await page.reload();
    assert.equal(await page.innerText("#add b"),"New profile");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.setViewportSize({width:1170,height:790});
    await page.evaluate(()=>{
      localStorage.setItem("codexauth.language","zh");
      const profiles=Array.from({length:21},(_,i)=>({id:crypto.randomUUID(),name:"studio"+String(i+1).padStart(2,"0")+"@example.com"}));
      localStorage.setItem("capy.browser.v1",JSON.stringify(profiles));
      localStorage.setItem("capy.browser.last",profiles[3].id);
    });
    await page.reload();
    await page.waitForSelector("#profileGrid .profile-tile");
    assert.equal(await page.locator(".profile-tile").count(),21);
    assert.equal(await page.innerText(".profile-tile:first-child b"),"studio04");
    assert.ok(await page.evaluate(()=>document.querySelector("#list").clientHeight/document.querySelector(".entry").offsetHeight>=15));
    assert.ok(await page.evaluate(()=>document.querySelector("#profileGrid").scrollHeight<=document.querySelector("#profileGrid").clientHeight));
    if(process.env.CAPY_GRID_PREVIEW)await page.screenshot({path:process.env.CAPY_GRID_PREVIEW});
    await page.fill("#find","studio17");
    assert.equal(await page.locator(".profile-tile").count(),1);
    await page.click(".profile-tile");
    assert.equal(await page.innerText("#current"),"studio17@example.com");
    assert.deepEqual(errors,[]);
    console.log("Workspace passed: create, switch, resume, search, rename, archive, restore, browser consent, per-account batch import, profile reuse and profile deletion.");
  } finally { await close(); }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
