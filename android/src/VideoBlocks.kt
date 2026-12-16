package app.capyswitch.pocket

import java.io.IOException

// Match the desktop's aligned file operation. Keep four blocks (6 MiB) at most.
internal class VideoBlocks(val length:Long, private val fetch:(Long)->ByteArray) {
    companion object { const val BLOCK = 1536 * 1024 }
    private val cache = LinkedHashMap<Long, ByteArray>(4, .75f, true)
    @Volatile private var closed = false
    init { require(length in 1..134217728L) }

    @Synchronized fun read(position:Long, target:ByteArray, offset:Int, count:Int):Int {
        if (closed) throw IOException("Closed")
        require(position >= 0 && offset >= 0 && count >= 0 && offset <= target.size-count)
        if (count == 0) return 0
        if (position >= length) return -1
        val start = position - position % BLOCK
        val bytes = cache[start] ?: fetch(start).also {
            if (closed || it.size.toLong() != minOf(BLOCK.toLong(), length-start)) throw IOException("Incomplete block")
            if (cache.size >= 4) cache.remove(cache.keys.first())
            cache[start] = it
        }
        val index = (position-start).toInt()
        val n = minOf(count,bytes.size-index)
        bytes.copyInto(target,offset,index,index+n)
        return n
    }
    fun close() { closed = true }
}
