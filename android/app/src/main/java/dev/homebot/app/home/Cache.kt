package dev.homebot.app.home

import kotlinx.serialization.KSerializer
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** What HomeBot last said, on disk, so the app never opens empty. Raw replies, one file for each question, a folder for each server. */
class DiskCache(private val root: File, private val limit: Long = 24L shl 20) {
    // One at a time, so a wipe comes after every write before it.
    private val queue = Executors.newSingleThreadExecutor { r -> Thread(r, "cache").apply { priority = Thread.MIN_PRIORITY; isDaemon = true } }
    private val pages = File(root, "homebot-pages")
    private val home = File(root, "home.json")
    private fun name(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).take(16).joinToString("") { "%02x".format(it) }
    fun file(key: String, origin: String) = File(File(pages, name(origin)), name(key))

    class Kept(val data: ByteArray, val at: Long)
    fun read(key: String, origin: String): Kept? = file(key, origin).let { f -> if (f.exists()) runCatching { Kept(f.readBytes(), f.lastModified()) }.getOrNull() else null }
    /** How long ago this was last heard, in seconds. */
    fun age(key: String, origin: String): Double? = file(key, origin).lastModified().takeIf { it > 0 }?.let { (System.currentTimeMillis() - it) / 1000.0 }
    fun write(data: ByteArray, key: String, origin: String) { val f = file(key, origin); queue.execute { put(data, f); trim() } }
    fun remove(key: String, origin: String) { val f = file(key, origin); queue.execute { f.delete() } }
    fun readHome(): ByteArray? = runCatching { home.readBytes() }.getOrNull()
    fun writeHome(data: ByteArray) = queue.execute { put(data, home) }
    fun wipe() = wait { pages.deleteRecursively(); home.delete() }
    /** Waits for the writes so far, before the app is put to sleep. */
    fun flush() = wait {}
    private fun wait(job: () -> Unit) { runCatching { queue.submit(job).get(2, TimeUnit.SECONDS) } }

    private fun put(data: ByteArray, f: File) {
        runCatching {
            f.parentFile?.mkdirs()
            val new = File(f.path + ".new"); new.writeBytes(data)
            if (!new.renameTo(f)) new.delete()
        }
    }
    /** Past reports pile up, so the oldest go first once it is all too big. */
    private fun trim() {
        val files = pages.walkTopDown().filter { it.isFile }.toList()
        var total = files.sumOf { it.length() }
        if (total <= limit) return
        for (f in files.sortedBy { it.lastModified() }) { if (total <= limit) break; total -= f.length(); f.delete() }
    }
}

/** One question for HomeBot and how to read the answer. A kept answer is read the same way as a live one. */
class Ask<T>(val path: String, val query: Map<String, String> = emptyMap(), val tag: String = "", val seconds: Long = 8, val read: (ByteArray) -> T) {
    // `tag` is part of the name it is kept under but not of the request: "today" means another day tomorrow.
    val key: String = path + "?" + query.toSortedMap().entries.joinToString("&") { "${it.key}=${it.value}" } + if (tag.isEmpty()) "" else "#$tag"
    companion object {
        fun <T> of(s: KSerializer<T>, path: String, query: Map<String, String> = emptyMap(), tag: String = "", seconds: Long = 8, snake: Boolean = false) =
            Ask(path, query, tag, seconds) { (if (snake) snakeJson else plainJson).read(s, it) }
    }
}

/** A report made of one or more answers. `build` gets one value for each question, null where it went unanswered. */
class Source<T>(val asks: List<Ask<*>>, val keep: Double = 86400.0, val sample: () -> T, val build: (List<Any?>) -> T) {
    val id = asks.joinToString(" ") { it.key }
    companion object {
        @Suppress("UNCHECKED_CAST")
        fun <T : Any> of(ask: Ask<T>, keep: Double = 86400.0, sample: () -> T) = Source(listOf(ask), keep, sample) { (it[0] ?: throw HomeError.Unreachable) as T }
    }
}

/** Every question whose answer is kept for next time. */
object Asks {
    val modes = Ask.of(ModesReply.serializer(), "/api/modes")
    val colours = Ask.of(ColoursReply.serializer(), "/api/colours")
    val energy = Ask.of(EnergyReply.serializer(), "/api/energy", mapOf("hours" to "24"))
    val needs = Ask.of(NeedsReply.serializer(), "/api/history/attention", seconds = 25, snake = true)
    val check = Ask.of(HomeCheck.serializer(), "/api/home-check", seconds = 60)
    val shelves = Ask.of(Shelves.serializer(), "/api/music", seconds = 30)
    val cinema = Ask.of(CinemaStore.Shelf.serializer(), "/api/cinema/home", seconds = 25)
    val kitchen = Ask.of(KitchenState.serializer(), "/api/kitchen")
    val book = Ask.of(KitchenBook.serializer(), "/api/kitchen/book", seconds = 12)
    val routines = Ask.of(RoutinesReply.serializer(), "/api/routines")
    val prints = Ask.of(PrintsReply.serializer(), "/api/printer/prints", seconds = 5)
    fun titles(mood: String, type: String? = null, query: String = "") =
        Ask.of(TitlesReply.serializer(), "/api/cinema/titles", buildMap { put("mood", mood); type?.let { put("type", it) }; if (query.isNotEmpty()) put("q", query) }, seconds = 25)
    fun picture(id: String) = Ask("/api/printer/prints/$id/picture.png") { decodePicture(it) ?: throw HomeError.Server(0) }
}
