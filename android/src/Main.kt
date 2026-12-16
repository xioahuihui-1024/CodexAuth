@file:Suppress("DEPRECATION","OVERRIDE_DEPRECATION")
package app.capyswitch.pocket

import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.os.*
import android.view.*
import android.widget.*
import android.net.Uri
import android.text.*
import com.remodex.mobile.core.model.*
import com.remodex.mobile.ui.sidebar.*
import com.remodex.mobile.data.TurnAttachmentCodec
import java.time.Instant
import java.util.concurrent.Executors
import org.json.*

class Main:Activity(){
 val bg=Color.rgb(245,248,247)
 val ink=Color.rgb(23,40,43)
 val muted=Color.rgb(85,108,108)
 val green=Color.rgb(14,94,78)
 val wash=Color.rgb(218,241,231)
 lateinit var root:LinearLayout
 lateinit var vault:Vault
 var relay:Relay?=null
 val io=Executors.newFixedThreadPool(3)
 val main=Handler(Looper.getMainLooper())
 var screen=0
 var state="start"
 var active=false
 var videoDialog:Dialog?=null
 val updater by lazy { AppUpdates(this) }
 var current=""
 var onPhotos:((List<Uri>)->Unit)?=null
 var pickerScreen=0
 var export:JSONObject?=null
 var drafts=mutableMapOf<String,String>()
 var editor:EditText?=null
 fun dp(n:Int)=(n*resources.displayMetrics.density).toInt()
 fun box(horizontal:Boolean=false)=LinearLayout(this).apply{orientation=if(horizontal)0 else 1;gravity=if(horizontal)Gravity.CENTER_VERTICAL else Gravity.NO_GRAVITY}
 fun View.round(color:Int,r:Int=16){background=GradientDrawable().apply{setColor(color);cornerRadius=dp(r).toFloat()}}
 fun <T:View> LinearLayout.add(v:T,weight:Float=0f,gap:Int=0):T{
    val vertical=orientation==1
    val lp=LinearLayout.LayoutParams(if(vertical)-1 else if(weight>0)0 else -2,if(!vertical)-2 else if(weight>0)0 else -2,weight)
    lp.setMargins(0,dp(gap),0,0);addView(v,lp);return v
 }
 fun label(s:String,size:Int=16,color:Int=ink,bold:Boolean=false)=TextView(this).apply{
   text=s;textSize=size.toFloat();setTextColor(color);if(bold)setTypeface(Typeface.DEFAULT_BOLD)
   setPadding(dp(6),dp(7),dp(6),dp(7));setLineSpacing(0f,1.15f)
 }
 fun button(s:String,solid:Boolean=false,action:()->Unit)=label(s,15,if(solid)Color.WHITE else green,true).apply{
    gravity=Gravity.CENTER;minHeight=dp(44);setPadding(dp(12),dp(7),dp(12),dp(7));round(if(solid)green else wash,15)
    setOnClickListener{action()}
 }
 fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_SHORT).show()
 fun reset(name:String){
   if(current.isNotEmpty())editor?.let{drafts[current]=it.text.toString()}
   screen++;state=name;editor=null;onPhotos=null;current=""
   root.removeAllViews()
 }
 fun header(title:String,back:(()->Unit)?=null):LinearLayout{
   val row=root.add(box(true),gap=5)
   if(back!=null)row.add(button("‹"){back()})
   row.add(label(title,18,ink,true).apply{maxLines=2;ellipsize=TextUtils.TruncateAt.END},1f)
   return row
 }
 fun <T> async(work:()->T,fail:()->Unit={toast("连接失败，请确认电脑在线")},done:(T)->Unit){
    val token=screen
    io.execute{
      val r=runCatching(work)
      main.post{if(screen==token&&!isDestroyed)r.fold(done){fail()}}
    }
 }
 override fun onCreate(b:Bundle?){
   super.onCreate(b);vault=Vault(this);root=box();root.setBackgroundColor(bg)
   root.setPadding(dp(14),dp(14),dp(14),dp(12))
   root.setOnApplyWindowInsetsListener{v,i->
     val top=if(Build.VERSION.SDK_INT>=30)i.getInsets(WindowInsets.Type.systemBars()).top else i.systemWindowInsetTop
     val bottom=if(Build.VERSION.SDK_INT>=30)i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime()).bottom else i.systemWindowInsetBottom
     v.setPadding(dp(14),top+dp(6),dp(14),bottom+dp(8));i
   }
   setContentView(root);relay=runCatching{vault.load()}.getOrNull()
   if(relay!=null)home() else welcome()
 }
 override fun onResume(){super.onResume();active=true;updater.resume()}
 override fun onPause(){active=false;videoDialog?.dismiss();super.onPause()}
 override fun onDestroy(){screen++;main.removeCallbacksAndMessages(null);io.shutdownNow();super.onDestroy()}
 override fun onBackPressed(){when(state){"chat"->home();"scan","pair"->welcome();else->super.onBackPressed()}}
 fun welcome(){
   reset("welcome")
   header("CapySwitch").apply{add(button("检查更新"){updater.check(true)})}.add(button("关于"){about()})
   root.add(label("连接你的电脑",30,ink,true),gap=56)
   root.add(label("打开电脑上的 CapySwitch，在「设置 → 手机接力」生成二维码。已绑定浏览器时需先在电脑上撤销原授权。",16,muted))
   root.add(button("扫描配对二维码",true){
     if(checkSelfPermission(android.Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)requestPermissions(arrayOf(android.Manifest.permission.CAMERA),11) else scan()
   },gap=24)
   root.add(label("只扫描自己电脑上的二维码。手机将能查看本机项目和历史，并在当前账号下提交任务。",13,muted),gap=10)
 }
 fun about(){
   AlertDialog.Builder(this).setTitle("CapySwitch · ${updater.version}").setMessage("独立 Android 客户端\n复用 OpenCodexLabs/open-codex-mobile 的图片和会话模块，二维码识别使用 ZXing。\n\n"+assets.open("LICENSE").bufferedReader().use{it.readText()}).setNeutralButton("检查更新"){_,_->updater.check(true)}.setPositiveButton("关闭",null).show()
 }
 override fun onRequestPermissionsResult(code:Int,p:Array<out String>,g:IntArray){
   super.onRequestPermissionsResult(code,p,g)
   if(code==11 && g.firstOrNull()==0)scan()else toast("请允许使用相机扫码")
 }
 fun scan(){
   reset("scan");header("扫描电脑上的二维码"){welcome()}
   root.add(Scanner(this,{s->
     val code=runCatching{Vault.parse(s)}.getOrNull()
     if(code==null){welcome();toast("二维码格式不正确")}else confirm(code)
   },{welcome();toast("相机不可用")}),1f,12)
 }
 fun confirm(code:Relay){
   reset("pair");header("确认中继"){welcome()}
   root.add(label(code.origin,21,green,true),gap=36)
   root.add(button("这是我的服务器，继续",true){pair(code)},gap=20)
 }
 fun pair(code:Relay){
   reset("pair");header("请在电脑上确认"){welcome()}
   val phone=Relay(code.origin,randomKey())
   root.add(label(phone.route.take(6).uppercase(),36,green,true),gap=50)
   root.add(label("请核对两端标记一致，再在电脑上允许接管。",16,muted))
   val n=screen
   async({
     val deadline=System.currentTimeMillis()+180000
     var requested=false
     while(n==screen && System.currentTimeMillis()<deadline){
       if(!requested)requested=runCatching{code.call(obj("op" to "pair","device" to phone.secret)).optBoolean("waiting")}.getOrDefault(false)
       if(runCatching{phone.call(obj("op" to "ping")).optBoolean("ok")}.getOrDefault(false))return@async true
       Thread.sleep(1800)
     };false
   },{welcome();toast("配对未完成")}){ok->
     if(ok && runCatching{vault.save(phone)}.isSuccess){relay=phone;home()}else{welcome();toast("配对已过期，请重新扫码")}
   }
 }
 fun settings(){
   AlertDialog.Builder(this).setTitle("连接设置").setMessage(relay?.origin+"\n\n移除本机记录后，仍需在电脑上撤销手机授权。").setPositiveButton("关闭",null)
    .setNeutralButton("关于"){_,_->about()}.setNegativeButton("移除记录"){_,_->vault.clear();relay=null;drafts.clear();welcome()}.show()
 }
 override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?){
   super.onActivityResult(requestCode,resultCode,data)
   if(resultCode!=RESULT_OK || screen!=pickerScreen || data==null)return
   if(requestCode==41){
     val clip=data.clipData
     val picked=if(clip==null)listOfNotNull(data.data) else
       (0 until clip.itemCount).mapNotNull{clip.getItemAt(it).uri}.distinct()
     if(picked.isNotEmpty())onPhotos?.invoke(picked)
   }else if(requestCode==42)data.data?.let{picked(it,requestCode)}
 }
 fun home(){
   reset("home");val client=relay?:return welcome()
   val row=header("CapySwitch")
   row.add(button("更新"){updater.check(true)})
   row.add(button("设置"){settings()})
   val search=root.add(EditText(this).apply{hint="搜索项目或会话";setSingleLine();textSize=16f;round(Color.WHITE);setTextColor(ink);setPadding(dp(15),dp(12),dp(15),dp(12))},gap=14)
   val status=root.add(label("正在连接电脑…",13,muted))
   val scroll=root.add(ScrollView(this),1f)
   val list=box();scroll.addView(list)
   var threads=listOf<CodexThread>()
   fun show(){
     val query=search.text.toString().trim()
     val groups=SidebarThreadGrouping.makeGroups(threads.filter{it.title.contains(query,true)||it.projectDisplayName.contains(query,true)})
     list.removeAllViews()
     for(group in groups.filter{it.threads.isNotEmpty()}){
       val name=when(group.kind){SidebarThreadGroupKind.Chats->"未归类";SidebarThreadGroupKind.Archived->"已归档";else->group.label}
       val rows=box()
       val head=list.add(label(name+"  ·  "+group.threads.size,15,green,true),gap=12)
       head.setOnClickListener{rows.visibility=if(rows.visibility==0)8 else 0}
       list.add(rows)
       for(t in group.threads){
         val cell=rows.add(box(true),gap=5);cell.round(Color.WHITE);cell.setPadding(dp(8),dp(7),dp(8),dp(7))
         cell.add(label(t.title.ifBlank{"未命名会话"}).apply{maxLines=2;ellipsize=TextUtils.TruncateAt.END},1f)
         cell.add(label(SidebarRelativeTimeFormatter.compactLabel(t)?:"",12,muted))
         cell.setOnClickListener{chat(t)}
       }
     }
   }
   search.addTextChangedListener(object:TextWatcher{
    override fun afterTextChanged(s:Editable?){show()}
    override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
    override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){}
   })
   val token=screen
   fun refresh(){
     if(token!=screen)return
     if(!active){main.postDelayed({refresh()},1000);return}
     async({
       val rows=mutableListOf<CodexThread>()
       do{
         val data=client.call(obj("op" to "list","offset" to rows.size))
         val names=data.optJSONArray("projects").rows().associate{it.getString("id") to it.optString("name")}
         val page=data.getJSONArray("items").rows()
         for(t in page){
           val pid=t.optString("project").takeIf{it in names}?:""
           rows+=CodexThread(t.getString("id"),t.optString("title"),pid,names[pid]?:"",Instant.ofEpochSecond(t.optLong("updated")),if(t.optBoolean("archived"))CodexThreadSyncState.archivedLocal else CodexThreadSyncState.live)
         }
       }while(data.optBoolean("more")&&page.isNotEmpty());rows.distinctBy{it.id}
     },{status.text="等待电脑上线 · 自动重连中";main.postDelayed({refresh()},4500)}){data->
        status.text="●  已连接   ·   "+data.size+" 条会话"
        if(data!=threads){threads=data;show()}
        main.postDelayed({refresh()},8500)
     }
   }
   main.post{refresh()}
 }
}
