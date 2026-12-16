package app.capyswitch.pocket

import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.widget.LinearLayout
import org.json.JSONObject

private val tokenPattern=Regex("""\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|!?\[([^\]\n]*)\]\(([^)\n]+)\)""")
private val divider=Regex("""^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$""")
private fun cells(line:String)=line.trim().trim('|').split('|').map{it.trim()}
private fun inline(text:String):SpannableStringBuilder{
    val result=SpannableStringBuilder()
    var last=0
    for(match in tokenPattern.findAll(text)){
        result.append(text.substring(last,match.range.first))
        val start=result.length
        val parts=match.groupValues
        val value=parts.drop(1).firstOrNull{it.isNotBlank()}.orEmpty()
        result.append(value)
        if(result.length>start){
            val style=when{
                parts[3].isNotEmpty()->TypefaceSpan("monospace")
                parts[5].isNotEmpty()->StyleSpan(Typeface.ITALIC)
                else->StyleSpan(Typeface.BOLD)
            }
            result.setSpan(style,start,result.length,Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        last=match.range.last+1
    }
    return result.append(text.substring(last))
}

// Keep file operations on the desktop-provided attachment handles only.
fun Main.renderBody(row:LinearLayout,body:String,files:List<JSONObject>){
    val links=files.map{it.optString("link")}.toSet()
    val lines=body.lines()
    val paragraph=mutableListOf<String>()
    fun flush(){
        val text=paragraph.joinToString("\n").trim()
        paragraph.clear()
        if(text.isNotEmpty())row.add(label("").apply{this.text=inline(text);setTextIsSelectable(true)})
    }
    var i=0
    while(i<lines.size){
        val raw=lines[i++]
        val line=raw.trim()
        if(line.startsWith("```")){
            flush()
            val code=mutableListOf<String>()
            while(i<lines.size && !lines[i].trim().startsWith("```"))code.add(lines[i++])
            i++
            row.add(label(code.joinToString("\n"),13).apply{typeface=Typeface.MONOSPACE;round(bg,8);setTextIsSelectable(true)})
        }else if(line.contains('|') && i<lines.size && divider.matches(lines[i])){
            flush()
            val headers=cells(line)
            i++
            while(i<lines.size && lines[i].contains('|')){
                val values=cells(lines[i++])
                val card=row.add(box(),gap=4).apply{round(bg,10);setPadding(dp(5),dp(3),dp(5),dp(3))}
                values.forEachIndexed{j,v->
                    if(v.isNotBlank()){
                        val pair=card.add(box(true))
                        pair.add(label(headers.getOrNull(j).orEmpty(),13,muted),0.35f)
                        pair.add(label("",14,ink,j==0).apply{text=inline(v);setTextIsSelectable(true)},0.65f)
                        if(v !in links && Regex("""\]\((?:file:|/?[A-Za-z]:[/\\]).+\)""").containsMatchIn(v)){
                            card.add(label("仅电脑端可用",12,muted))
                        }
                    }
                }
            }
        }else if(line.matches(Regex("""#{1,6}\s+.+"""))){
            flush()
            row.add(label("",18,ink,true).apply{text=inline(line.substringAfter(' '))})
        }else if(line !in links && line!="---"){
            paragraph.add(raw.replaceFirst(Regex("""^(\s*)[-*] """ ),"$1• "))
        }
    }
    flush()
}
