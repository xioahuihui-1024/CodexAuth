package app.capyswitch.pocket

import android.app.*
import android.content.*
import android.graphics.*
import android.net.Uri
import android.view.*
import android.widget.*
import com.remodex.mobile.core.model.*

import org.json.*
import java.io.File

fun Main.chat(t:CodexThread){
 reset("chat")
 val client=relay?:return
 val token=screen
 current=t.id
 val id=t.id
 header(t.title){home()}
 val status=root.add(label("同步中…",13,muted))
 val scroll=root.add(ScrollView(this),1f)
 val feed=box();scroll.addView(feed)
 val older=feed.add(button("更早的对话"){}).apply{visibility=8}
 val messages=feed.add(box())
 val dock=root.add(box(),gap=6)
 val tray=dock.add(HorizontalScrollView(this)).apply{visibility=View.GONE}
 val strip=box(true);tray.addView(strip)
 val photos=mutableListOf<PhotoDraft>()
 var maxPhotos=1
 var preparing=false
 val field=dock.add(EditText(this).apply{
    hint="继续这条会话…";maxLines=4;textSize=16f;setTextColor(ink);round(Color.WHITE);setText(drafts[id]?:"")
    setPadding(dp(12),dp(10),dp(12),dp(10))
 })
 editor=field
 val bar=dock.add(box(true),gap=6)
 val pick=bar.add(button("＋"){
   pickerScreen=token
   startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply{type="image/*";putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);addCategory(Intent.CATEGORY_OPENABLE)},41)
 })
 var models=listOf<JSONObject>()
 var model="";var effort="";var actual="";var actualEffort=""
 val modelBtn=bar.add(button("跟随"){},1f)
 val effortBtn=bar.add(button("强度"){})
 val send=bar.add(button("发送",true){})
 val levels=mapOf("none" to "关","minimal" to "最低","low" to "低","medium" to "中","high" to "高","xhigh" to "极高","max" to "最大","ultra" to "超高")
 fun update(){
   modelBtn.text=model.ifBlank{actual.ifBlank{"跟随"}}.replace("gpt-","GPT-")
   effortBtn.text=levels[effort]?:if(model.isBlank())levels[actualEffort]?:"强度" else "默认"
 }
 modelBtn.setOnClickListener{
   val opts=listOf("")+models.map{it.getString("id")}
   AlertDialog.Builder(this).setTitle("下次发送使用").setItems(opts.map{it.ifBlank{"跟随会话"}}.toTypedArray()){_,i->model=opts[i];effort="";update()}.show()
 }
 effortBtn.setOnClickListener{
   val choices=models.find{it.optString("id")==model.ifBlank{actual}}?.optJSONArray("efforts")
   val opts=listOf("")+(0 until (choices?.length()?:0)).map{choices!!.getString(it)}
   AlertDialog.Builder(this).setTitle("推理强度").setItems(opts.map{levels[it]?:"默认"}.toTypedArray()){_,i->effort=opts[i];update()}.show()
 }
 var epoch="";var next="";var busy=false;var reading=false;var first=true
 fun preview(){
   strip.removeAllViews()
   tray.visibility=if(photos.isEmpty())View.GONE else View.VISIBLE
   photos.forEachIndexed { index,photo->
     val tile=FrameLayout(this)
     tile.addView(ImageView(this).apply{
       setImageBitmap(photo.thumb);scaleType=ImageView.ScaleType.CENTER_CROP
       contentDescription="预览第 "+(index+1)+" 张图片"
       setOnClickListener{showPhoto(photo,index)}
     },FrameLayout.LayoutParams(dp(84),dp(84)))
     tile.addView(label("×",20,Color.WHITE,true).apply{
       setPadding(0,0,0,0);gravity=Gravity.CENTER;round(0xB3000000.toInt(),17)
       contentDescription="移除第 "+(index+1)+" 张图片"
       setOnClickListener{if(!busy&&!preparing){photos.removeAt(index);preview()}}
     },FrameLayout.LayoutParams(dp(34),dp(34),Gravity.TOP or Gravity.END))
     strip.addView(tile,LinearLayout.LayoutParams(dp(90),dp(92)))
   }
   strip.add(label(photos.size.toString()+" / "+maxPhotos,13,muted))
 }
 onPhotos={uris->
   val available=maxPhotos-photos.size
   if(available<=0)toast("最多可选 "+maxPhotos+" 张，请移除后再添加")
   else if(!preparing && !busy){
     if(uris.size>available)toast("本次只添加前 "+available+" 张")
     preparing=true;pick.isEnabled=false;pick.text="…";send.isEnabled=false
     fun finish(){preparing=false;pick.isEnabled=true;pick.text="＋";send.isEnabled=epoch.isNotEmpty()}
     async({uris.take(available).mapNotNull{uri->runCatching{loadDraft(uri)}.getOrNull()}},
       {finish();toast("读取图片失败")}){batch->
       finish()
       if(batch.size<minOf(available,uris.size))toast("部分图片过大或格式不支持")
       photos.addAll(batch);preview();tray.post{tray.fullScroll(View.FOCUS_RIGHT)}
     }
   }
 }
 val seen=mutableSetOf<String>()
 fun addMessage(m:JSONObject,pos:Int){
   val mine=m.optBoolean("me")
   val row=box()
   row.setPadding(dp(12),dp(8),dp(12),dp(8))
   row.round(if(mine)wash else Color.WHITE)
   val lp=LinearLayout.LayoutParams(-1,-2)
   lp.setMargins(if(mine)dp(28) else 0,dp(10),0,0)
   messages.addView(row,pos,lp)
   if(!mine)row.add(label("Codex",12,green,true))
   var body=m.optString("text")
   val files=m.optJSONArray("files").rows()
   if(mine)row.add(label(body.trim()).apply{setTextIsSelectable(true)})
   else renderBody(row,body,files)
   fun image(request:JSONObject){
     val view=row.add(ImageView(this).apply{adjustViewBounds=true;maxHeight=dp(340);contentDescription="图片"})
     val retry=row.add(label("加载图片…",13,muted))
     fun load(){
       async({
         val data=client.call(request.put("thread",id)).getString("url")
         val b=android.util.Base64.decode(data.substringAfter(','),0)
         val bounds=BitmapFactory.Options().apply{inJustDecodeBounds=true}
         BitmapFactory.decodeByteArray(b,0,b.size,bounds)
         bounds.inJustDecodeBounds=false
         while(maxOf(bounds.outWidth,bounds.outHeight)/bounds.inSampleSize.coerceAtLeast(1)>1600)bounds.inSampleSize=bounds.inSampleSize.coerceAtLeast(1)*2
         requireNotNull(BitmapFactory.decodeByteArray(b,0,b.size,bounds))
       },{retry.text="图片未加载 · 点击重试"}){bitmap->
         retry.visibility=8;view.setImageBitmap(bitmap)
         view.setOnClickListener{
           val v=ImageView(this).apply{setImageBitmap(bitmap);adjustViewBounds=true}
           AlertDialog.Builder(this).setView(v).setPositiveButton("关闭",null).show()
         }
       }
     }
     retry.setOnClickListener{load()};load()
   }
   val images=m.optJSONArray("images")
   for(i in 0 until (images?.length()?:0))image(obj("op" to "images","turn" to m.getString("turn"),"index" to images!!.getInt(i)))
   val attached=m.optJSONArray("photos")
   if(attached!=null && attached.length()>0){
     for(i in 0 until minOf(6,attached.length()))image(obj("op" to "photo","photo" to attached.getString(i)))
   }else if(!m.isNull("photo"))image(obj("op" to "photo","photo" to m.getString("photo")))
   for(f in files){
     val video=f.optString("type").startsWith("video/")
     val line=row.add(box(true),gap=6)
     if(video)line.add(button("▶  "+f.getString("name"),true){watchVideo(client,id,f)},1f).apply{
       maxLines=1;ellipsize=android.text.TextUtils.TruncateAt.MIDDLE
     }
     val save=button(if(video)"另存" else "↓  "+f.getString("name")){
       export=f.put("thread",id);pickerScreen=token
       startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply{
         type=f.getString("type");addCategory(Intent.CATEGORY_OPENABLE);putExtra(Intent.EXTRA_TITLE,f.getString("name"))
       },42)
     }
     line.add(save,if(video)0f else 1f)
   }
 }
 fun sync(history:Boolean=false){
   if(token!=screen||reading||!active)return
   reading=true;older.isEnabled=false
   val page=if(history)next else ""
   async({
     val pages=mutableListOf<JSONObject>()
     var cursor=page
     do{
       val p=client.call(obj("op" to "read","thread" to id,"page" to cursor))
       pages.add(p);cursor=p.optString("next")
     }while(cursor.isNotEmpty()&&pages.size<3&&(first||pages.last().getJSONArray("items").length()==0))
     pages
   },{reading=false;older.isEnabled=true;send.isEnabled=false;status.text="连接中断 · 正在重试";if(history)next=""}){pages->
     val head=pages.first()
     if(!history){
       val changed=epoch!=""&&epoch!=head.optString("epoch")
       epoch=head.optString("epoch")
       if(changed){model="";effort=""}
       status.text=when{head.optBoolean("archived")->"已归档 · 只读";changed->"电脑已换号";head.optBoolean("active")->"●  正在生成";else->"●  已同步"}
       actual=head.optString("model","");actualEffort=head.optString("thinking","")
       models=head.optJSONArray("models").rows();update()
       dock.visibility=if(head.optBoolean("archived"))8 else 0
       maxPhotos=head.optInt("maxPhotos",1).coerceIn(1,6)
       send.isEnabled=!busy&&!preparing&&epoch.isNotEmpty()
     }
     if(history||first)next=pages.last().optString("next")
     older.visibility=if(next.isBlank())8 else 0
     val height=feed.height
     val bottom=first||height-scroll.scrollY-scroll.height<dp(90)
     var count=0
     for(p in pages.reversed())for(m in p.optJSONArray("items").rows()){
       if(seen.add(m.optString("id",m.optString("text")))){
         addMessage(m,if(history)count else -1);count++
       }
     }
     if(count>0)scroll.post{if(history)scroll.scrollBy(0,feed.height-height)else if(bottom)scroll.fullScroll(View.FOCUS_DOWN)}
     first=false;reading=false;older.isEnabled=true
   }
 }
 send.isEnabled=false
 older.setOnClickListener{sync(true)}
 send.setOnClickListener{
   val text=field.text.toString().trim().ifBlank{if(photos.isNotEmpty())"请查看所附图片" else ""}
   if(text.isBlank()||busy||preparing)return@setOnClickListener
   if(photos.size>maxPhotos){toast("请先更新电脑端，或只选一张");return@setOnClickListener}
   val r=obj("op" to "send","thread" to id,"epoch" to epoch,"text" to text,"model" to model,"thinking" to effort)
   val batch=photos.toList()
   fun enable(){busy=false;send.isEnabled=true;pick.isEnabled=true;field.isEnabled=true;send.text="发送"}
   busy=true;send.isEnabled=false;pick.isEnabled=false;field.isEnabled=false;send.text="…"
   async({
     if(batch.size==1)r.put("photo",encode(batch.first().jpeg))
     if(batch.size>1)r.put("photos",JSONArray(batch.map{encode(it.fit(2100000/batch.size))}))
     check(client.call(r).optBoolean("sent"))
   },{enable();toast("送达未确认，请先核对会话，未自动重发")}) {
     enable();field.setText("");photos.clear();preview();toast("已提交到电脑");sync()
   }
 }
 fun tick(){if(screen==token){sync();main.postDelayed({tick()},1800)}}
 tick()
}

fun Main.picked(uri:Uri,code:Int){
 if(pickerScreen!=screen)return
 if(code==42){
   val f=export?:return
   val client=relay?:return
   toast("正在下载")
   async({
     val size=f.getLong("size");require(size in 1..134217728)
     var n=0L
     requireNotNull(contentResolver.openOutputStream(uri,"wt")).use{out->
       while(n<size){
         val part=client.call(obj("op" to "file","thread" to f.getString("thread"),"handle" to f.getString("id"),"offset" to n))
         val bytes=decode(part.getString("data"))
         require(bytes.isNotEmpty()&&bytes.size<=size-n);out.write(bytes);n+=bytes.size
       }
     }
   },{toast("下载未完成，请删除不完整的副本")}){toast("已保存");runCatching{startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri,f.getString("type")).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))}}
 }
}
