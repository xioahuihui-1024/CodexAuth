package app.capyswitch.pocket

import android.app.AlertDialog
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import android.widget.ImageView
import com.remodex.mobile.data.TurnAttachmentCodec
import java.io.ByteArrayOutputStream

class PhotoDraft(val jpeg:ByteArray,val thumb:Bitmap) {
    fun fit(limit:Int):ByteArray {
        if(jpeg.size<=limit)return jpeg
        var bitmap=requireNotNull(BitmapFactory.decodeByteArray(jpeg,0,jpeg.size))
        try {
            repeat(6) {
                val buf=ByteArrayOutputStream()
                check(bitmap.compress(Bitmap.CompressFormat.JPEG,78,buf))
                if(buf.size()<=limit)return buf.toByteArray()
                val smaller=Bitmap.createScaledBitmap(bitmap,maxOf(1,bitmap.width*3/4),maxOf(1,bitmap.height*3/4),true)
                if(smaller!==bitmap)bitmap.recycle()
                bitmap=smaller
            }
            error("Photo exceeds limit")
        } finally {bitmap.recycle()}
    }
}

fun Main.loadDraft(uri:Uri):PhotoDraft {
    val pic=requireNotNull(TurnAttachmentCodec.makeAttachment(this,uri))
    val bytes=Base64.decode(pic.payloadDataURL!!.substringAfter(','),0)
    val thumb=Base64.decode(pic.thumbnailBase64JPEG,0)
    val draft=PhotoDraft(bytes,requireNotNull(BitmapFactory.decodeByteArray(thumb,0,thumb.size)))
    return PhotoDraft(draft.fit(2100000),draft.thumb)
}

fun Main.showPhoto(photo:PhotoDraft,index:Int){
    val image=ImageView(this).apply{adjustViewBounds=true}
    val dialog=AlertDialog.Builder(this).setTitle("待发送 · 第 "+(index+1)+" 张")
        .setView(image).setPositiveButton("关闭",null).show()
    async({requireNotNull(BitmapFactory.decodeByteArray(photo.jpeg,0,photo.jpeg.size))},
        {toast("预览失败")}){if(dialog.isShowing)image.setImageBitmap(it)}
}
