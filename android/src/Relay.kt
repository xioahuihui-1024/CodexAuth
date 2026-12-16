package app.capyswitch.pocket

import java.net.URL
import javax.net.ssl.HttpsURLConnection
import java.util.Base64
import java.security.*
import javax.crypto.*
import javax.crypto.spec.*
import android.security.keystore.*
import android.content.Context
import org.json.JSONObject
import org.json.JSONArray

fun obj(vararg p:Pair<String,Any?>)=JSONObject().apply{for((k,v) in p)put(k,v)}
fun JSONArray?.rows()=(0 until (this?.length()?:0)).map{this!!.getJSONObject(it)}
fun encode(b:ByteArray)=Base64.getUrlEncoder().withoutPadding().encodeToString(b)
fun decode(s:String)=Base64.getUrlDecoder().decode(s)
fun randomKey()=encode(ByteArray(32).also{SecureRandom().nextBytes(it)})
fun hash(s:String)=MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString(""){"%02x".format(it)}
private fun cipher(mode:Int,key:Key,iv:ByteArray?=null)=Cipher.getInstance("AES/GCM/NoPadding").apply{
 if(iv==null)init(mode,key) else init(mode,key,GCMParameterSpec(128,iv))
}
class Vault(ctx:Context){
 private val prefs=ctx.getSharedPreferences("phone",0)
 private val alias="CapySwitch-v1"
 private fun localKey():Key{
   val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
   return ks.getKey(alias,null)?:KeyGenerator.getInstance("AES","AndroidKeyStore").run{
     init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
       .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build())
     generateKey()
   }
 }
 fun clear(){prefs.edit().clear().commit()}
 fun save(r:Relay){
   val c=cipher(Cipher.ENCRYPT_MODE,localKey())
   val data=encode(c.iv+c.doFinal((r.origin+"#"+r.secret).toByteArray()))
   check(prefs.edit().putString("device",data).commit())
 }
 fun load():Relay?{
   val raw=decode(prefs.getString("device",null)?:return null)
   val c=cipher(Cipher.DECRYPT_MODE,localKey(),raw.copyOf(12))
   return parse(String(c.doFinal(raw,12,raw.size-12),Charsets.UTF_8))
 }
 companion object{
   fun parse(s:String):Relay{
     val m=Regex("""(https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?)/?#([A-Za-z0-9_-]{43})""").matchEntire(s.trim())?:error("QR")
     return Relay(m.groupValues[1],m.groupValues[2])
   }
 }
}
class Relay(val origin:String,val secret:String){
 val route=hash(secret)
 private val key=SecretKeySpec(decode(secret),"AES")
 fun call(req:JSONObject):JSONObject{
   val c=cipher(Cipher.ENCRYPT_MODE,key)
   c.updateAAD("capy-in-v1".toByteArray())
   val iv=c.iv
   val packet=encode(iv+c.doFinal(req.put("at",System.currentTimeMillis()).toString().toByteArray()))
   val body=obj("route" to route,"box" to packet).toString().toByteArray()
   val conn=URL(origin+"/exchange").openConnection() as HttpsURLConnection
   try{
     conn.instanceFollowRedirects=false
     conn.connectTimeout=8000;conn.readTimeout=42000;conn.requestMethod="POST";conn.doOutput=true
     conn.setRequestProperty("Content-Type","application/json")
     conn.setRequestProperty("Origin",origin)
     conn.setFixedLengthStreamingMode(body.size)
     conn.outputStream.use{it.write(body)}
     check(conn.responseCode==200 && conn.contentLength<=8500000)
     val bytes=java.io.ByteArrayOutputStream()
     conn.inputStream.use{input->
       val buf=ByteArray(16384)
       while(true){
         val n=input.read(buf)
         if(n<0)break
         check(bytes.size()+n<=8500000)
         bytes.write(buf,0,n)
       }
     }
     val reply=decode(JSONObject(bytes.toString("UTF-8")).getString("box"))
     val d=cipher(Cipher.DECRYPT_MODE,key,reply.copyOf(12))
     d.updateAAD(("capy-out-v1:"+encode(iv)).toByteArray())
     val result=JSONObject(String(d.doFinal(reply,12,reply.size-12),Charsets.UTF_8))
     check(!result.has("error"))
     return result
   }finally{conn.disconnect()}
 }
}
