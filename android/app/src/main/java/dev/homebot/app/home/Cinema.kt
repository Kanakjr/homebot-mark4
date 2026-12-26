package dev.homebot.app.home

import androidx.compose.runtime.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.max
import kotlin.math.min

/** Pictures come from the same place Cinema gets them. */
fun filmArt(kind: String, id: String) = "https://images.metahub.space/$kind/medium/$id/img"

@Immutable @Serializable
data class Film(val id: String, val type: String, val title: String, val year: Int? = null, val rating: Double? = null, val minutes: Int? = null, val genres: List<String>? = null, val reason: String? = null) {
    val isSeries get() = type == "series"
    /** "2025, 7.5" */
    val note: String get() = listOfNotNull(year?.toString(), rating?.digits(1)).joinToString(", ").ifEmpty { if (isSeries) "Series" else "Film" }
}
@Immutable @Serializable
data class Going(val id: String, val type: String, val title: String, val resume: Boolean = false, val season: Int? = null, val episode: Int? = null, val progress: Double? = null, val minutesLeft: Int? = null)
@Immutable @Serializable
data class Coming(val id: String, val title: String, val season: Int, val episode: Int, val name: String? = null, val airs: String? = null, val out: Boolean = false) {
    fun at() = if (out) "Out now" else filmDay(airs) ?: "Soon"
}
@Serializable data class TitlesReply(val titles: List<Film>)

@Immutable @Serializable
data class FilmCard(val overview: String? = null, val saved: Boolean = false, val onServer: Boolean = false, val resume: Boolean = false, val minutesLeft: Int? = null, val season: Int? = null, val episode: Int? = null,
                    val year: Int? = null, val rating: Double? = null, val minutes: Int? = null, val genres: List<String>? = null, val episodes: List<Part> = emptyList()) {
    @Immutable @Serializable data class Part(val season: Int, val episode: Int, val name: String? = null, val airs: String? = null, val out: Boolean = false, val watched: Boolean = false) { val key get() = season * 10_000 + episode }
    /** Where to go on: the one half seen, else the first one out that was not seen after the last one that was. */
    val next: Part? get() {
        if (season != null && episode != null) episodes.firstOrNull { it.season == season && it.episode == episode }?.let { return it }
        val main = episodes.filter { it.season > 0 }
        return main.drop(main.indexOfLast { it.watched } + 1).firstOrNull { it.out } ?: main.firstOrNull { it.out }
    }
    fun after(s: Int, e: Int) = episodes.firstOrNull { it.season > 0 && it.key > s * 10_000 + e }
}

@Immutable @Serializable
data class CinemaScreen(val id: String, val name: String, val desktop: Boolean = false, val playing: Playing? = null) {
    @Immutable @Serializable data class Mark(val type: String, val start: Double, val end: Double? = null)
    @Immutable @Serializable
    data class Playing(val id: String? = null, val type: String? = null, val title: String, val season: Int? = null, val episode: Int? = null, val seconds: Double = 0.0, val duration: Double = 0.0, val paused: Boolean = false,
                       val loading: Boolean? = null, val volume: Double? = null, val age: Double = 0.0, val segments: List<Mark> = emptyList()) {
        fun position(now: Long, seen: Long): Double = min(if (duration > 0) duration else Double.MAX_VALUE, seconds + if (paused || loading == true) 0.0 else age + max(0L, now - seen) / 1000.0)
        val doing get() = if (paused) "Paused" else if (loading == true) "Loading" else "Playing"
        /** The part that can be skipped now. A scene after the credits is not one. */
        fun skippable(s: Double): Pair<String, Double>? = segments.firstOrNull { it.type in setOf("intro", "recap", "credits") && s >= it.start && s < (it.end ?: 0.0) - 2 }?.let { "Skip ${it.type}" to it.end!! }
        val part: String? get() = if (season != null && episode != null) "Season $season, episode $episode" else null
    }
}
@Serializable private data class ScreensReply(val screens: List<CinemaScreen>)

/** "Tomorrow", "Monday" or "31 December" */
fun filmDay(iso: String?): String? {
    val d = iso?.let { runCatching { Instant.parse(it) }.getOrNull() ?: stamp(it) }?.day() ?: return null
    val days = ChronoUnit.DAYS.between(LocalDate.now(), d)
    return if (days == 0L) "Today" else if (days == 1L) "Tomorrow" else if (days in 2..6) d.say("EEEE") else d.say("d MMMM")
}

/** Cinema, as HomeBot passes it on. Kept between visits to the page. */
@Stable
class CinemaStore(private val home: HomeStore) {
    @Immutable @Serializable data class Shelf(@SerialName("continue") val going: List<Going> = emptyList(), val episodes: List<Coming> = emptyList())
    data class Start(val id: String, val name: String, val season: Int?, val episode: Int?, val screen: String)

    var shelf by mutableStateOf<Shelf?>(null)
    var problem by mutableStateOf<String?>(null)
    val rows = mutableStateMapOf<String, List<Film>>()
    val failed = mutableStateMapOf<String, Boolean>()
    var screens by mutableStateOf<List<CinemaScreen>?>(null)
    var seen by mutableLongStateOf(nowMs()); private set
    var starting by mutableStateOf<Start?>(null); private set
    var card by mutableStateOf<FilmCard?>(null); private set       // about `open`
    var cardProblem by mutableStateOf<String?>(null); private set
    var following by mutableStateOf<FilmCard?>(null); private set  // about the series that is on
    private var followingID: String? = null
    private var heldUntil = 0L
    private var volumeJob: Job? = null
    private val rowTimes = HashMap<String, Long>()
    private var turn = 0
    /** The film or series whose card is open. */
    var open by mutableStateOf<Film?>(null); private set
    fun show(f: Film?) { if (open?.id != f?.id) { card = null; cardProblem = null }; open = f }
    private var chosen by mutableStateOf(home.vault?.prefs?.getString("cinemaScreen", null))

    /** Where things play: the one that was picked, the one that is on, else the Mac. */
    val screen: CinemaScreen? get() { val s = screens.orEmpty(); return s.firstOrNull { it.id == chosen } ?: s.firstOrNull { it.playing != null } ?: s.firstOrNull { it.desktop } ?: s.firstOrNull() }
    fun choose(s: CinemaScreen) { chosen = s.id; home.vault?.prefs?.edit()?.putString("cinemaScreen", s.id)?.apply() }

    // Reading

    /** What was last seen, before HomeBot has answered. No screens: what plays there is only shown once it is heard. */
    fun restore(s: Shelf?, films: List<Film>?) {
        if (shelf == null) shelf = s
        if ("all|" !in rows && films != null) rows["all|"] = films // no time is noted for the row, so it is asked for again
    }
    suspend fun loadShelf(): Boolean {
        if (home.demo || home.frozen || home.client == null) return false
        val r = attempt { home.get(Asks.cinema) }
        r.getOrNull()?.let { if (shelf != it) shelf = it; problem = null; return true }
        if (shelf == null) problem = if (r.lost(404)) "HomeBot needs its update before it can show Cinema." else r.exceptionOrNull().words() ?: "Cinema didn’t load. I’ll keep trying."
        return false
    }
    suspend fun loadRow(mood: String, type: String? = null, query: String = "") {
        val k = key(mood, type, query)
        if (home.demo) { rows[k] = Demo.films.filter { (type == null || it.type == type) && it.title.contains(query, true) }; return }
        if (home.frozen || home.client == null || (k in rows && nowMs() - (rowTimes[k] ?: 0) < 900_000)) return
        failed.remove(k)
        attempt { home.get(Asks.titles(mood, type, query), keep = k == "all|").titles } // only the row the page opens on is kept for next time
            .onSuccess { if (rows[k] != it) rows[k] = it; rowTimes[k] = nowMs() }.onFailure { if (k !in rows) failed[k] = true }
    }
    suspend fun loadScreens() {
        val c = home.client
        if (home.demo || home.frozen || c == null) return
        val mine = turn
        val r = attempt { plainJson.read(ScreensReply.serializer(), c.get("/api/cinema/screens")) }.getOrNull() ?: return
        // Just after a tap the screen has not reported back yet, and would undo what was shown.
        if (mine != turn || nowMs() < heldUntil) return
        val was = screen?.playing?.id
        screens = r.screens; seen = nowMs()
        starting?.let { s -> val p = r.screens.firstOrNull { it.id == s.screen }?.playing; if (p?.id == s.id && (s.season == null || (p.season == s.season && p.episode == s.episode))) starting = null }
        if (was != screen?.playing?.id) loadShelf()
        follow()
    }
    /** Knows what comes after the episode that is on. */
    private suspend fun follow() {
        val p = screen?.playing; val id = p?.id
        if (p?.type != "series" || id == null) { following = null; followingID = null; return }
        if (followingID == id) return
        followingID = id; following = null
        val got = details(id, "series")
        if (followingID == id) { if (got != null) following = got else followingID = null }
    }
    private suspend fun details(id: String, type: String): FilmCard? = attempt { plainJson.read(FilmCard.serializer(), home.client!!.get("/api/cinema/title/$type/$id", seconds = 25)) }.getOrNull()
    suspend fun loadCard() {
        val f = open ?: return
        if (card != null) return
        if (home.demo) { card = Demo.filmCard(f); return }
        val got = details(f.id, f.type)
        if (open?.id != f.id) return
        if (got != null) card = got else cardProblem = "The details didn’t load, but you can still play it."
    }

    // Doing

    fun play(id: String, type: String, name: String, season: Int? = null, episode: Int? = null, fromStart: Boolean = false) {
        if (home.frozen) return
        val s = screen
        if (s == null) { home.say(if (screens == null) "Cinema isn’t answering yet" else "Open Cinema on the Mac first, then try again"); return }
        show(null)
        if (home.demo) { change(s.id) { it.copy(playing = CinemaScreen.Playing(id, type, name, season, episode, 0.0, 5400.0, volume = 40.0)) }; return }
        turn++
        val start = Start(id, name, season, episode, s.id)
        starting = start
        val body = linkedMapOf<String, Any?>("screen" to s.id, "id" to id, "type" to type, "from_start" to fromStart)
        if (season != null && episode != null) { body["season"] = season; body["episode"] = episode }
        home.scope.launch {
            attempt { home.client?.post("/api/cinema/play", toJson(body) as kotlinx.serialization.json.JsonObject, 25) }.onFailure { if (starting === start) starting = null; home.say(it.words() ?: "$name didn’t start"); return@launch }
            delay(75_000)
            if (starting === start) { starting = null; home.say("$name hasn’t started. Have a look at ${s.name}.") }
        }
    }
    fun pause() { val p = screen?.playing ?: return; send(if (p.paused) "resume" else "pause") { it.copy(seconds = it.position(nowMs(), seen), age = 0.0, paused = !it.paused) } }
    fun seek(s: Double) {
        val p = screen?.playing ?: return
        val to = max(0.0, if (p.duration > 0) min(p.duration, s) else s)
        send("seek", "seconds" to to.whole()) { it.copy(seconds = to, age = 0.0) }
    }
    fun jump(by: Double) { screen?.playing?.let { seek(it.position(nowMs(), seen) + by) } }
    fun stop() { val s = screen ?: return; if (home.frozen) return; send("stop") { it }; change(s.id) { it.copy(playing = null) } }
    /** Shows every step, sends only where the finger comes to rest. */
    fun setVolume(v: Int) {
        val s = screen ?: return
        if (s.playing == null) return
        hold(); change(s.id) { it.copy(playing = it.playing?.copy(volume = v.toDouble())) }
        volumeJob?.cancel()
        volumeJob = home.scope.launch { delay(180); send("volume", "volume" to v) { it } }
    }
    private fun hold() { heldUntil = nowMs() + 3000; turn++ }
    private fun change(id: String, edit: (CinemaScreen) -> CinemaScreen) {
        // Everything shown is counted from `seen`, so the others move along with it.
        val now = nowMs()
        val moved = screens?.map { s -> s.copy(playing = s.playing?.let { it.copy(seconds = it.position(now, seen), age = 0.0) }).let { if (it.id == id) edit(it) else it } }
        seen = now; screens = moved
    }
    private fun send(action: String, vararg more: Pair<String, Any?>, show: (CinemaScreen.Playing) -> CinemaScreen.Playing) {
        val s = screen
        if (home.frozen || s == null) return
        change(s.id) { it.copy(playing = it.playing?.let(show)) }
        if (home.demo) return
        hold()
        val mine = turn
        home.scope.launch {
            attempt { home.client?.post("/api/cinema/control", json("screen" to s.id, "action" to action, *more)) }.onFailure { home.say(it.words() ?: "${s.name} didn’t answer"); if (mine == turn) { heldUntil = 0; loadScreens() } }
        }
    }
    fun save(f: Film) {
        if (card?.saved != false) return
        card = card?.copy(saved = true)
        if (home.demo) return
        home.scope.launch {
            attempt { home.client?.post("/api/cinema/save", json("id" to f.id, "type" to f.type), 20) }.onSuccess { rows.keys.filter { it.startsWith("saved") }.forEach(rows::remove) }
                .onFailure { if (open?.id == f.id) card = card?.copy(saved = false); home.say(it.words() ?: "${f.title} was not saved") }
        }
    }
    /** "Not for me", or taking it back. */
    suspend fun dismiss(f: Film, undo: Boolean): Boolean {
        if (home.demo) return true
        return attempt {
            home.client?.post("/api/cinema/dismiss", json("id" to f.id, "type" to f.type, "undo" to undo))
            if (undo) rowTimes.clear() else for (k in rows.keys.toList()) if (!k.startsWith("?") && !k.startsWith("saved")) rows[k] = rows.getValue(k).filter { it.id != f.id }
            home.drop(Asks.titles("all"))
        }.onFailure { home.say(it.words() ?: "That didn’t reach Cinema") }.isSuccess
    }
    fun sample(s: Shelf, films: List<Film>, on: List<CinemaScreen>) { shelf = s; screens = on; seen = nowMs(); following = Demo.filmCard(films[3]); for (m in listOf("all", "scary", "funny", "hindi", "short", "anime", "saved")) rows["$m|"] = films }

    companion object { fun key(mood: String, type: String?, query: String = "") = if (query.isEmpty()) "$mood|${type ?: ""}" else "?" + query.lowercase() }
}
