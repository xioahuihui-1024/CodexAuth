package com.remodex.mobile.core.model
import java.time.Instant
enum class CodexThreadSyncState { live,archivedLocal }
data class CodexThread(val id:String,val title:String,val projectKey:String,val projectDisplayName:String,
 val updatedAt:Instant?,val syncState:CodexThreadSyncState,val isPinned:Boolean=false){
 val pinnedRank:Int?=null; val createdAt:Instant?=null
 val normalizedProjectPath:String?=projectKey.ifEmpty{null}
}
