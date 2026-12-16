package app.capyswitch.pocket

import android.app.Dialog
import android.graphics.Color
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.view.*
import android.widget.*
import java.io.IOException
import org.json.JSONObject

private class Stream(client:Relay, thread:String, file:JSONObject):MediaDataSource() {
    private val blocks = VideoBlocks(file.getLong("size")) { start ->
        val reply = client.call(obj("op" to "file","thread" to thread,
            "handle" to file.getString("id"),"offset" to start))
        decode(reply.getString("data"))
    }
    override fun readAt(position:Long,buffer:ByteArray,offset:Int,size:Int):Int =
        try { blocks.read(position,buffer,offset,size) }
        catch (e:Exception) { throw IOException("Video read failed",e) }
    override fun getSize() = blocks.length
    override fun close() = blocks.close()
}

private fun stamp(ms:Int) = "%d:%02d".format(ms/60000, ms/1000%60)

fun Main.watchVideo(client:Relay,thread:String,file:JSONObject) {
    val dialog = Dialog(this,android.R.style.Theme_Material_NoActionBar_Fullscreen)
    val content = box().apply { setBackgroundColor(Color.BLACK);setPadding(dp(12),dp(8),dp(12),dp(20)) }
    val top = content.add(box(true))
    top.add(label(file.getString("name"),15,Color.WHITE,true).apply{maxLines=2},1f)
    top.add(button("关闭"){dialog.dismiss()})
    val frame = content.add(FrameLayout(this),1f)
    val surface = SurfaceView(this)
    frame.addView(surface,FrameLayout.LayoutParams(-1,-1,Gravity.CENTER))
    val status = content.add(label("正在缓冲…",14,Color.WHITE))
    val controls = content.add(box(true))
    val player = MediaPlayer()
    val source = Stream(client,thread,file)
    var ready = false
    var started = false
    var dragging = false
    var disposed = false
    val play = controls.add(button("播放",true){})
    val bar = controls.add(SeekBar(this),1f)
    val time = controls.add(label("0:00",13,Color.WHITE))
    play.isEnabled=false;bar.isEnabled=false
    fun resize() {
        if(disposed || !ready) return
        val w=player.videoWidth; val h=player.videoHeight
        if(w<=0 || h<=0 || frame.width==0 || frame.height==0)return
        val scale=minOf(frame.width.toFloat()/w,frame.height.toFloat()/h)
        surface.layoutParams=FrameLayout.LayoutParams((w*scale).toInt(),(h*scale).toInt(),Gravity.CENTER)
    }
    fun failed() {
        ready=false;play.isEnabled=false;bar.isEnabled=false
        status.text="播放失败，请检查电脑连接或视频格式。可返回会话另存文件。"
    }
    fun toggle() {
        if(!ready || disposed)return
        runCatching {
            if(player.isPlaying){player.pause();play.text="播放"}
            else {player.start();play.text="暂停"}
        }.onFailure { failed() }
    }
    play.setOnClickListener{toggle()}
    surface.setOnClickListener{toggle()}
    bar.setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener {
        override fun onStartTrackingTouch(s:SeekBar){dragging=true}
        override fun onStopTrackingTouch(s:SeekBar){
            dragging=false
            if(ready && !disposed) player.seekTo(s.progress.toLong(),MediaPlayer.SEEK_CLOSEST_SYNC)
        }
        override fun onProgressChanged(s:SeekBar,p:Int,user:Boolean){if(user)time.text=stamp(p)}
    })
    fun tick(){
        if(disposed || !ready)return
        if(!dragging){
            bar.progress=player.currentPosition
            time.text=stamp(bar.progress)+" / "+stamp(bar.max)
        }
        main.postDelayed({tick()},500)
    }
    player.setOnErrorListener { _,_,_->failed();true }
    player.setOnInfoListener { _,what,_->
        if(what==MediaPlayer.MEDIA_INFO_BUFFERING_START)status.text="正在缓冲…"
        if(what==MediaPlayer.MEDIA_INFO_BUFFERING_END)status.text=""
        true
    }
    player.setOnPreparedListener {
        if(!disposed && active){
            ready=true; status.text=""; bar.max=it.duration.coerceAtLeast(1)
            play.isEnabled=true;bar.isEnabled=true;resize();toggle();tick()
        }
    }
    player.setOnCompletionListener{play.text="重播"}
    frame.addOnLayoutChangeListener{_,_,_,_,_,_,_,_,_->resize()}
    surface.holder.addCallback(object:SurfaceHolder.Callback{
        override fun surfaceCreated(h:SurfaceHolder){
            if(disposed)return
            player.setDisplay(h)
            if(!started){
                started=true
                runCatching {player.setDataSource(source);player.prepareAsync()}.onFailure{failed()}
            }
        }
        override fun surfaceChanged(h:SurfaceHolder,f:Int,w:Int,height:Int){}
        override fun surfaceDestroyed(h:SurfaceHolder){if(!disposed)player.setDisplay(null)}
    })
    dialog.setOnDismissListener {
        disposed=true;ready=false;source.close()
        if(videoDialog===dialog)videoDialog=null
        Thread{player.release()}.start()
    }
    dialog.setContentView(content)
    dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    videoDialog=dialog;dialog.show()
}
