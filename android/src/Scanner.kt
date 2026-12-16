@file:Suppress("DEPRECATION")
package app.capyswitch.pocket

import android.hardware.Camera
import android.view.*
import android.content.Context
import com.google.zxing.*
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

class Scanner(ctx:Context,val result:(String)->Unit,val failed:()->Unit):SurfaceView(ctx), SurfaceHolder.Callback{
 private var camera:Camera?=null
 init{holder.addCallback(this)}
 override fun surfaceCreated(h:SurfaceHolder){
   try{
     val cam=Camera.open()
     camera=cam
     val params=cam.parameters
     if("continuous-picture" in params.supportedFocusModes)params.focusMode="continuous-picture"
     params.supportedPreviewSizes.minByOrNull{kotlin.math.abs(it.width-1280)}?.let{params.setPreviewSize(it.width,it.height)}
     cam.parameters=params
     cam.setDisplayOrientation(90);cam.setPreviewDisplay(h);cam.startPreview()
     val size=cam.parameters.previewSize
     val reader=QRCodeReader()
     var frames=0
     cam.setPreviewCallback{data,_->
       if(data!=null && frames++%6==0){
         val qr=runCatching{
           val lum=PlanarYUVLuminanceSource(data,size.width,size.height,0,0,size.width,size.height,false)
           reader.decode(BinaryBitmap(HybridBinarizer(lum))).text
         }.getOrNull()
         if(qr!=null){cam.setPreviewCallback(null);post{result(qr)}}
       }
     }
   }catch(e:Exception){post{failed()}}
 }
 override fun surfaceChanged(h:SurfaceHolder,f:Int,w:Int,t:Int){}
 override fun surfaceDestroyed(h:SurfaceHolder){camera?.apply{setPreviewCallback(null);stopPreview();release()};camera=null}
}
