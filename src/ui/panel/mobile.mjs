import { api } from "../shared/ui.mjs";

export function wireMobile() {
  if (api.platform !== "win32" || !api.mobileControl) return;
  const $ = (id) => document.getElementById("mobile" + id);
  const dialog = $("Dialog");
  const english = () => document.documentElement.lang.startsWith("en");
  const say = (zh, en) => english() ? en : zh;
  let timer, pending = false, shown = false;
  $("Open").hidden = false;
  $("Open").onclick = () => {
    dialog.showModal();
    $("Title").textContent = say("手机接力", "Mobile access");
    $("Note").textContent = say("仅配对自己的手机。授权后可查看本机所有项目和历史对话，并以当前 Codex 权限发送开发任务。换号后授权保留。", "Pair only your phone. It can see all local projects and chat history and send tasks with current Codex permissions, even after switching accounts.");
    update("status");
    clearInterval(timer);
    timer = setInterval(() => update("status"), 1600);
  };
  dialog.onclose = () => {
    clearInterval(timer);
    if (shown) update("revoke");
    clearQR();
  };
  function clearQR() {
    $("Code").width = 1;
    $("Code").hidden = true;
    shown = false;
  }
  function paint({size, bits}) {
    const cvs = $("Code"), ctx = cvs.getContext("2d");
    cvs.width = cvs.height = (size + 8) * 6;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, cvs.width, cvs.height);
    ctx.fillStyle = "#0b212b";
    for(let i=0;i<bits.length;i++) if(bits[i]==="1") ctx.fillRect((i%size+4)*6,(Math.floor(i/size)+4)*6,6,6);
    cvs.hidden = false;
    shown = true;
  }
  async function update(op) {
    if (pending) return;
    pending = true;
    try {
      const s = await api.mobileControl(op);
      if (!dialog.open) return;
      if (s.qr) paint(s.qr);
      if (!s.expires || s.verify) clearQR();
      $("Status").textContent = s.paired
        ? (s.last && Date.now()-s.last<15000 ? say("手机在线", "Phone connected") : say("已绑定 · ", "Paired · ") + new Date(s.paired).toLocaleString())
        : s.verify ? say("核对手机标记  ", "Match code  ") + s.verify
        : s.expires ? say("用系统相机扫码 · ", "Scan with camera · ") + Math.ceil((s.expires-Date.now())/1000)+"s"
        : s.configured ? say("尚未绑定设备", "No phone paired") : say("请先配置自托管中继", "Set up your relay first");
      $("Primary").hidden = !!s.paired || (!!s.expires && !s.verify) || !s.configured;
      $("Primary").textContent = s.verify ? say("标记一致，允许接管", "Match & approve") : say("生成配对二维码", "Show QR code");
      $("Primary").onclick=()=>update(s.verify?"approve":"pair");
      $("Revoke").hidden = !(s.paired || s.expires);
      $("Revoke").textContent=s.paired?say("撤销手机授权", "Revoke access"):say("取消配对", "Cancel");
      $("Revoke").onclick=()=>update("revoke");
      $("Endpoint").textContent = s.paired ? (s.online ? say("中继已连接", "Relay online") : say("正在连接中继…", "Connecting…")) : say("扫码后请用同一个浏览器打开，勿分享二维码。", "Keep using the same browser. Never share this QR.");
    } catch (e) { $("Status").textContent=e.message; }
    finally {pending=false;}
  }
}
