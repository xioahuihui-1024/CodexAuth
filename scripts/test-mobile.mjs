// Browser-level loopback test with disposable keys and synthetic project data.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const pair = randomBytes(32).toString("base64url");
const digest = key => createHash("sha256").update(key).digest("hex");
let key, epoch="one", approved=false, offline=false, sent=0;
const server=createServer(async(req,res)=>{
  const file={"/":"index.html","/phone.css":"phone.css","/phone.js":"phone.js"}[req.url];
  if(file){
    res.setHeader("Content-Type",file.endsWith("js")?"text/javascript":file.endsWith("css")?"text/css":"text/html;charset=utf-8");
    return res.end(readFileSync(new URL("../mobile/"+file,import.meta.url)));
  }
  if(req.url!=="/exchange"||offline){res.writeHead(503);return res.end()}
  const chunks=[];
  for await (const chunk of req)chunks.push(chunk);
  const {route,box}=JSON.parse(Buffer.concat(chunks));
  const k=route===digest(pair)?pair:key;
  if(!k||route!==digest(k)||(!approved&&k===key)){res.writeHead(503);return res.end()}
  const raw=Buffer.from(box,"base64url"),iv=raw.subarray(0,12);
  const dec=createDecipheriv("aes-256-gcm",Buffer.from(k,"base64url"),iv);
  dec.setAAD(Buffer.from("capy-in-v1"));
  dec.setAuthTag(raw.subarray(-16));
  const msg=JSON.parse(Buffer.concat([dec.update(raw.subarray(12,-16)),dec.final()]));
  let value;
  switch(msg.op){
    case "pair":key=msg.device;value={waiting:true};break;
    case "ping":value={ok:true};break;
    case "images":value=msg.index===0?{url:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}:{images:[{turn:"turn1",index:0,time:"2026-10-02T00:00:00Z"}]};break;
    case "list":value={projects:[{id:"a",name:"CapySwitch"}],items:[{id:"test",title:"手机实测",project:"a",updated:1700000000,archived:false}]};break;
    case "read":
      value={epoch,turn:"turn1",models:[{id:"gpt-demo",efforts:["medium","high"]}],next:msg.page?"":"page2",items:msg.page?[{id:"a",me:true,text:"历史测试",images:[0],turn:"turn1"}]:[{id:"b",me:false,text:"来自电脑 <script>",files:[{id:"f",name:"sample.pdf",size:3,type:"application/pdf",link:"[pdf](sample.pdf)"}]}]};
      if(sent&&!msg.page)value.items.push({id:"c",me:true,text:"来自手机"});
      break;
    case "file":assert.equal(msg.handle,"f");value={data:"YWJj"};break;
    case "send":
      assert.equal(msg.model,"gpt-demo");assert.equal(msg.thinking,"high");assert.equal(Buffer.from(msg.photo,"base64url")[0],255);
      assert.equal(msg.epoch,"two");assert.equal(msg.text,"来自手机");
      sent++;value={sent:true};break;
    default:throw Error("unexpected action");
  }
  const out=randomBytes(12),cipher=createCipheriv("aes-256-gcm",Buffer.from(k,"base64url"),out);
  cipher.setAAD(Buffer.from("capy-out-v1:"+iv.toString("base64url")));
  res.end(JSON.stringify({box:Buffer.concat([out,cipher.update(JSON.stringify(value)),cipher.final(),cipher.getAuthTag()]).toString("base64url")}));
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
let browser;
try{
  browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true});
  page.setDefaultTimeout(12000);
  const url="http://127.0.0.1:"+server.address().port+"/";
  await page.goto(url+"#"+pair);
  await page.getByText("等待电脑确认").waitFor();
  assert.equal(await page.locator("#code").textContent(),digest(key).slice(0,6).toUpperCase());
  assert.equal(page.url(),url);
  approved=true;
  await page.locator("#list button").waitFor();
  await page.reload();
  await page.locator("#list button").click();
  await page.getByText("来自电脑 <script>").waitFor();
  await page.getByText("历史测试").waitFor();
  await page.locator(".inline-img").click();
  await page.locator("#image-preview-save-link").waitFor();
  await page.locator("#image-preview-close-button").click();
  const download=page.waitForEvent("download");
  await page.locator(".attachment").click();
  assert.equal((await download).suggestedFilename(),"sample.pdf");
  await page.locator("#album").click();
  await page.locator("#photos button").click();
  await page.locator("#photos img").waitFor();
  assert.equal(await page.locator("#photos img").evaluate(img=>img.naturalWidth),1);
  await page.locator("#close").click();
  offline=true;
  await page.getByText("重新连接中…").waitFor();
  offline=false;epoch="two";
  await page.getByText(/电脑已切换账号/).waitFor();
  await page.locator("#model").selectOption("gpt-demo");
  await page.locator("#effort").selectOption("high");
  const image=await page.screenshot();
  await page.locator("#file").setInputFiles({name:"test.png",mimeType:"image/png",buffer:image});
  await page.locator("#thumb").waitFor();
  await page.locator("#draft").fill("来自手机");
  await page.locator("#send").click();
  await page.locator("#messages .me").filter({hasText:"来自手机"}).waitFor();
  assert.equal(sent,1);
  assert.equal(await page.locator("#messages > div").count(),3);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log("Mobile browser passed: pairing, persistence, paging, disconnection, account change, single send, narrow screen");
}finally{
  await browser?.close();server.close();
}
