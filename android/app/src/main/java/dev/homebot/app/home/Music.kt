package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlin.math.roundToInt

@Immutable @Serializable
data class Song(val uri: String, val title: String, val artist: String = "", val album: String = "", val art: String? = null, val seconds: Int = 0) {
    companion object {
        private val extra = Regex("""\s*[-–(\[]\s*(from|feat\.?|remaster(ed)?|original motion)\b.*$""", RegexOption.IGNORE_CASE)
        /** "Song - From “A Film”" is just "Song" where there is little room. */
        fun short(t: String) = t.replace(extra, "").ifEmpty { t }
    }
}
/** Songs kept together, e.g. everything on repeat this month. */
@Immutable @Serializable
data class Crate(val id: String, val name: String, val note: String = "", val songs: List<Song>) {
    /** The first four different covers. */
    val covers: List<String?> get() { val o = ArrayList<String?>(); for (s in songs) if (s.art == null || s.art !in o) { o += s.art; if (o.size == 4) break }; return o }
}
/** A playlist or an album: something Spotify plays as a whole. */
@Immutable @Serializable data class Tape(val uri: String, val name: String, val by: String = "", val count: Int = 0, val art: String? = null)
@Immutable @Serializable
data class Shelves(val crates: List<Crate>, val albums: List<Tape>, val tapes: List<Tape>, val hours: Hours) { @Serializable data class Hours(val minutes: List<Double>, val since: Double? = null) }
@Serializable private data class SongsReply(val songs: List<Song>, val line: String = "")

/** When the music is on, in words. */
data class Listening(val title: String, val detail: String, val loud: Set<Int>) {
    companion object {
        fun of(h: Shelves.Hours): Listening? {
            val m = h.minutes
            if (m.size != 24) return null
            val peak = m.indices.maxBy { m[it] }
            if (m[peak] <= 0) return null
            val total = (m.sum() / 60).roundToInt()
            val beside = listOf(peak - 1, peak + 1).filter { it in m.indices }.maxBy { m[it] }
            return Listening(if (peak < 5 || peak > 20) "Night owl" else if (peak < 12) "Morning person" else if (peak < 17) "Afternoon listener" else "Evening listener",
                "${name(peak)} is your loudest hour, $total hour${if (total == 1) "" else "s"}${h.since?.let { " since ${instant(it).local().say("MMMM")}" } ?: ""}",
                setOf(peak) + if (m[beside] > m[peak] * 0.6) setOf(beside) else emptySet())
        }
        fun name(h: Int) = "${if (h % 12 == 0) 12 else h % 12} ${if (h < 12) "am" else "pm"}"
    }
}

/** Whether HomeBot answered. What was shown before stays when it does not. */
suspend fun HomeStore.loadShelves(): Boolean {
    if (demo || frozen || client == null) return false
    val r = attempt { get(Asks.shelves) }
    r.getOrNull()?.let { if (shelves != it) shelves = it; shelvesProblem = null; return true }
    if (shelves == null) shelvesProblem = if (r.lost(404)) "HomeBot needs its update before it can show your records." else r.exceptionOrNull().words() ?: "Your records didn’t load. I’ll keep trying."
    return false
}
suspend fun HomeStore.loadNext() {
    val c = client
    if (demo || frozen || c == null || player?.isSpotify != true) return
    val s = attempt { plainJson.read(SongsReply.serializer(), c.get("/api/music/next")).songs }.getOrNull() ?: return
    if (client?.server == c.server && comingUp != s) comingUp = s
}

/** Plays from one record to the end of its crate, then from the front. */
fun HomeStore.play(songs: List<Song>, from: Song? = null) {
    if (songs.isEmpty()) return
    val i = songs.indexOfFirst { it.uri == from?.uri }.coerceAtLeast(0)
    val order = (songs.drop(i) + songs.take(i)).take(50)
    begin(order[0].title, order[0], "uris" to order.map { it.uri })
}
fun HomeStore.play(t: Tape) = begin(t.name, null, "context_uri" to t.uri)

private fun HomeStore.begin(name: String, song: Song?, what: Pair<String, Any?>) {
    if (frozen || musicStarting != null) return
    if (demo) {
        pretend(SPOTIFY) { it.copy(state = "playing").with("media_title" to name, "media_artist" to (song?.artist ?: "Sample playlist"), "media_position" to 0, "media_duration" to 200, "entity_picture" to null) }
        playerSeen[SPOTIFY] = nowMs(); return
    }
    musicStarting = name
    val mixing = player?.isSpotify == true && player?.shuffle == true && song != null
    scope.launch {
        // Spotify would start a shuffled list anywhere, not at the record that was tapped.
        if (mixing) attempt { request("shuffle", "state" to false) }
        attempt { request("play", what) }.onFailure { say(it.words() ?: "$name didn’t start. Pick a speaker, then try again.") }
        musicStarting = null
    }
}
private suspend fun HomeStore.request(action: String, param: Pair<String, Any?>) {
    val d = client?.post("/api/entities/$SPOTIFY/action", json("action" to action, "params" to mapOf(param)), 20) ?: throw HomeError.Unreachable
    // HomeBot can answer "ok" and still say inside that the player refused.
    val r = runCatching { plainJson.parseToJsonElement(String(d)) }.getOrNull()["result"]
    if (r["success"].bool == false) throw r["error"].string?.let { HomeError.Said(it) } ?: HomeError.Unreachable
}

fun HomeStore.askMood(text: String) {
    val t = text.trim(); val c = client
    if (t.length < 2 || frozen || moodBusy) return
    if (demo || c == null) { say("Moods need the real HomeBot"); return }
    moodBusy = true
    scope.launch {
        attempt { plainJson.read(SongsReply.serializer(), c.post("/api/music/mood", json("text" to t.take(200)), 45)) }
            .onSuccess { comingUp = it.songs.drop(1); say(it.line.ifEmpty { "${it.songs.size} songs for that" }) }
            .onFailure { say(it.words() ?: "I couldn’t find songs for that") }
        moodBusy = false
    }
}
