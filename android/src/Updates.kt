@file:Suppress("DEPRECATION")
package app.capyswitch.pocket

import android.app.AlertDialog
import android.content.*
import android.content.pm.PackageManager
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.provider.Settings
import java.io.File
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray

private const val MIME = "application/vnd.android.package-archive"
private const val PATH = "content://app.capyswitch.pocket.update/update.apk"
private const val REPO = "xioahuihui-1024/CodexAuth"
private const val LIMIT = 48 * 1024 * 1024
private fun packageFile(ctx:Context) = File(ctx.cacheDir,"update.apk")

// Only the system installer receives read access to this one verified file.
class UpdateFile:ContentProvider() {
    override fun onCreate()=true
    override fun getType(uri:Uri) = if(uri.toString()==PATH) MIME else null
    override fun openFile(uri:Uri,mode:String):ParcelFileDescriptor {
        require(uri.toString()==PATH && mode=="r")
        return ParcelFileDescriptor.open(packageFile(requireNotNull(context)),ParcelFileDescriptor.MODE_READ_ONLY)
    }
    override fun query(uri:Uri,projection:Array<out String>?,selection:String?,args:Array<out String>?,order:String?):MatrixCursor {
        require(uri.toString()==PATH)
        val cols=(projection?:arrayOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE)).filter{
            it==OpenableColumns.SIZE || it==OpenableColumns.DISPLAY_NAME
        }
        return MatrixCursor(cols.toTypedArray()).apply {
            addRow(cols.map{if(it==OpenableColumns.SIZE)packageFile(requireNotNull(context)).length() else "update.apk"})
        }
    }
    override fun insert(uri:Uri,values:ContentValues?):Uri?=null
    override fun delete(uri:Uri,selection:String?,args:Array<out String>?)=0
    override fun update(uri:Uri,values:ContentValues?,selection:String?,args:Array<out String>?)=0
}

internal data class Release(val name:String,val url:String,val digest:String,val size:Int)
internal fun number(s:String):Long {
    require(s.matches(Regex("""\d{1,5}\.\d{1,5}\.\d{1,5}""")))
    return s.split(".").fold(0L){n,v->n*100000+v.toLong()}
}
internal fun newest(list:JSONArray):Release? {
    val candidates=mutableListOf<Release>()
    for(r in list.rows()){
        val tag=r.optString("tag_name")
        if(r.optBoolean("draft",true)||r.optBoolean("prerelease",true)||
            !tag.matches(Regex("""(?:android|capyswitch)-v\d+\.\d+\.\d+""")))continue
        for(a in r.optJSONArray("assets").rows()){
            val file=a.optString("name")
            val name=Regex("""CapySwitch-Android-(\d{1,5}\.\d{1,5}\.\d{1,5})\.apk""").matchEntire(file)?.groupValues?.get(1)?:continue
            val url="https://github.com/$REPO/releases/download/$tag/$file"
            val digest=a.optString("digest")
            val size=a.optLong("size",0)
            if(a.optString("state")=="uploaded" && a.optString("browser_download_url")==url &&
                digest.matches(Regex("sha256:[a-f0-9]{64}")) && size in 1..LIMIT.toLong())
                candidates.add(Release(name,url,digest.removePrefix("sha256:"),size.toInt()))
        }
    }
    return candidates.maxByOrNull{number(it.name)}
}

private fun readHttps(address:String,limit:Int):ByteArray {
    var url=URL(address)
    repeat(4){
        require(url.protocol=="https" && url.userInfo==null && url.port in listOf(-1,443) &&
            url.host in setOf("api.github.com","github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"))
        val c=url.openConnection() as HttpsURLConnection
        try {
            c.instanceFollowRedirects=false;c.connectTimeout=10000;c.readTimeout=30000
            c.setRequestProperty("User-Agent","CapySwitch-Android")
            if(c.responseCode in listOf(301,302,303,307,308))url=URL(url,c.getHeaderField("Location"))
            else{
                check(c.responseCode==200 && c.contentLengthLong<=limit)
                return c.inputStream.use{input->
                    val out=java.io.ByteArrayOutputStream()
                    val block=ByteArray(16384)
                    while(true){
                        val n=input.read(block)
                        if(n<0)break
                        check(out.size()+n<=limit)
                        out.write(block,0,n)
                    }
                    out.toByteArray()
                }
            }
        }finally{c.disconnect()}
    }
    error("Redirect limit")
}

class AppUpdates(private val app:Main) {
    private val pm=app.packageManager
    private val own=pm.getPackageInfo(app.packageName,PackageManager.GET_SIGNATURES)
    val version=own.versionName?:"0.0.0"
    private val prefs=app.getSharedPreferences("updates",Context.MODE_PRIVATE)
    private var busy=false
    private var waiting=false
    fun resume(){
        if(waiting){
            waiting=false
            if(pm.canRequestPackageInstalls()) install() else app.toast("未允许安装，已取消更新")
        }else if(System.currentTimeMillis()-prefs.getLong("checked",0)>86400000L)check(false)
    }
    private fun <T> run(fail:String?,work:()->T,done:(T)->Unit){
        if(busy)return
        busy=true
        app.io.execute{
            val result=runCatching(work)
            app.main.post{
                busy=false
                if(app.active && !app.isDestroyed && !app.isFinishing)
                    result.fold(done){if(fail!=null)app.toast(fail)}
            }
        }
    }
    fun check(manual:Boolean){
        if(busy){if(manual)app.toast("正在检查或下载更新");return}
        if(manual)app.toast("正在检查更新…")
        prefs.edit().putLong("checked",System.currentTimeMillis()).apply()
        run(if(manual)"无法检查更新，请稍后重试" else null,{
            val data=readHttps("https://api.github.com/repos/$REPO/releases?per_page=30",2097152)
            requireNotNull(newest(JSONArray(data.toString(Charsets.UTF_8))))
        }){release->
            if(number(release.name)<=number(version)){
                if(manual)app.toast("已是最新版 · $version")
            }else if(manual || (app.state in listOf("home","welcome") && app.videoDialog==null)){
                AlertDialog.Builder(app).setTitle("发现 Android 新版 "+release.name)
                    .setMessage("当前版本 $version · %.1f MB\n下载后由系统确认覆盖安装，保留现有配对。".format(release.size/1048576.0))
                    .setNegativeButton("稍后",null).setPositiveButton("下载并安装"){_,_->download(release)}.show()
            }else prefs.edit().remove("checked").apply()
        }
    }
    private fun download(r:Release){
        app.toast("正在下载并校验安装包…")
        run("下载或签名校验失败，未安装",{
            val bytes=readHttps(r.url,r.size)
            require(bytes.size==r.size)
            require(MessageDigest.getInstance("SHA-256").digest(bytes).joinToString(""){"%02x".format(it)}==r.digest)
            val tmp=File(app.cacheDir,"pending.apk")
            try{
                tmp.writeBytes(bytes)
                val apk=requireNotNull(pm.getPackageArchiveInfo(tmp.path,PackageManager.GET_SIGNATURES))
                require(apk.packageName==app.packageName && apk.versionName==r.name && apk.versionCode>own.versionCode)
                val signatures=requireNotNull(own.signatures)
                require(signatures.isNotEmpty() && signatures.contentEquals(apk.signatures))
                require(tmp.renameTo(packageFile(app)))
            }finally{tmp.delete()}
        }){
            if(pm.canRequestPackageInstalls())install()
            else AlertDialog.Builder(app).setTitle("允许安装更新")
                .setMessage("请在系统设置中允许 CapySwitch 安装应用，然后返回继续。")
                .setNegativeButton("取消",null).setPositiveButton("打开设置"){_,_->
                    waiting=true
                    runCatching{app.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+app.packageName)))}
                        .onFailure{waiting=false;app.toast("请在系统设置中允许安装应用")}
                }.show()
        }
    }
    private fun install(){
        runCatching{
            app.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(PATH),MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        }.onFailure{app.toast("无法启动系统安装程序")}
    }
}
