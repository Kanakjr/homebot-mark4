package dev.homebot.app.home

import android.util.Log
import androidx.compose.runtime.*
import dev.homebot.app.printer.PrintShape
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.time.LocalTime
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

fun nowMs() = System.currentTimeMillis()

/** Runs something that may fail. A cancelled job stays cancelled. */
suspend inline fun <T> attempt(block: () -> T): Result<T> = try { Result.success(block()) } catch (e: CancellationException) { throw e } catch (e: Exception) { Result.failure(e) }
fun Result<*>.lost(code: Int) = (exceptionOrNull() as? HomeError.Server)?.code == code
/** What HomeBot itself said about it, if anything. */
fun Throwable?.words(): String? = (this as? HomeError.Said)?.words

/** Every device by its id, each with a state of its own, so that one lamp's news redraws one lamp. */
class Entities {
    private val all = LinkedHashMap<String, MutableState<Entity?>>()
    /** Goes up when devices come or go, for whoever looks through all of them. */
    private var shape by mutableIntStateOf(0)
    operator fun get(id: String): Entity? = (all[id] ?: run { shape; all.getOrPut(id) { mutableStateOf(null) } }).value
    operator fun set(id: String, e: Entity?) {
        val s = all.getOrPut(id) { mutableStateOf(null) }
        if ((s.value == null) != (e == null)) { s.value = e; shape++ } else if (s.value != e) s.value = e
    }
    val values: List<Entity> get() { shape; return all.values.mapNotNull { it.value } }
    fun starting(prefix: String): List<Entity> { shape; return all.entries.filter { it.key.startsWith(prefix) }.mapNotNull { it.value.value } }
    val isEmpty: Boolean get() { shape; return all.values.none { it.value != null } }
    fun replace(new: List<Entity>) { val ids = new.mapTo(HashSet()) { it.id }; for (k in all.keys.toList()) if (k !in ids) set(k, null); new.forEach { set(it.id, it) } }
    fun clear() = replace(emptyList())
}

/** The app's one picture of the home: live readings, plus what you just asked for until the lamp confirms it. */
@Stable
class HomeStore(val scope: CoroutineScope, val disk: DiskCache? = null, val prefetches: Boolean = false, val vault: Vault? = null) {
    enum class Link { Setup, Connecting, Live, Offline, BadKey }
    data class Toast(val text: String, val undo: Boolean = false, val id: UUID = UUID.randomUUID())

    var link by mutableStateOf(Link.Setup); private set
    val entities = Entities()
    /** What this home has, once HomeBot or the last visit has said so. */
    var known by mutableStateOf<HomeLayout?>(null); private set
    val layout get() = known ?: HomeLayout.nothing
    val lamps get() = layout.lamps
    fun lamp(id: String) = lamps.firstOrNull { it.entity == id }
    var lastSeen by mutableStateOf<Long?>(null); private set
    var power by mutableStateOf<List<PowerHour>>(emptyList()); private set
    var modes by mutableStateOf(RoomMode.builtIn); private set
    var mode by mutableStateOf<String?>(null); private set       // the one shown as chosen
    var colours by mutableStateOf(ColourChoice.builtIn); private set
    var toast by mutableStateOf<Toast?>(null); private set
    var answer by mutableStateOf<String?>(null); private set
    var asking by mutableStateOf(false); private set
    var demo by mutableStateOf(false); private set
    var homeCheck by mutableStateOf<HomeCheck?>(null)
    var heardNeeds by mutableStateOf<List<Need>?>(null)          // see History.kt

    // Music and printer, see Media.kt
    var speakers by mutableStateOf<List<Speaker>>(emptyList())
    var hold by mutableStateOf<MusicHold?>(null)
    var shelves by mutableStateOf<Shelves?>(null)                // see Music.kt
    var shelvesProblem by mutableStateOf<String?>(null)
    var comingUp by mutableStateOf<List<Song>>(emptyList())
    var musicStarting by mutableStateOf<String?>(null)
    var moodBusy by mutableStateOf(false)
    var cinema by mutableStateOf(CinemaStore(this)); private set
    var kitchen by mutableStateOf(KitchenStore(this)); private set
    var printerBusy by mutableStateOf<String?>(null)
    var prints by mutableStateOf<List<PastPrint>>(emptyList())   // newest first, see Prints.kt
    var printNow by mutableStateOf<String?>(null)
    val printArt = mutableStateMapOf<String, Picture>()
    var printShape by mutableStateOf<Pair<String, PrintShape>?>(null) // only the print being shown
    val playerSeen = HashMap<String, Long>()                     // when each player last told us its position
    var volumeJob: Job? = null
    var nextVolume: Int? = null

    // Routines and timers, see Routines.kt
    var routines by mutableStateOf<RoutinesReply?>(null)
    var routinesMissing by mutableStateOf(false)
    var routinesUnconfirmed by mutableStateOf(false)             // routines from last time, not yet heard again
    var routinesTurn = 0

    // Monitor, see Monitor.kt
    var monitorHold by mutableStateOf<MonitorHold?>(null)
    var monitorJob: Job? = null
    val monitorQueue = ArrayList<Triple<String, String, Map<String, Any?>>>()

    private data class Wish(val state: LampState, val until: Long)
    private val wishes = mutableStateMapOf<Lamp, Wish>()
    /** What Undo puts back. `tint` is the exact white or colour a lamp had, `air` the purifier's mode. */
    private class Before(val lamps: Map<Lamp, Pair<LampState, Map<String, Any?>>>, val mode: String?, val air: String?)
    private var before: Before? = null
    /** `exact` is set by Undo and modes: send the colour even if it looks unchanged, and leave the corner lamp alone. */
    private class Send(val state: LampState, val exact: Map<String, Any?>?)
    var client: HomeClient? = null; private set
    private var loop: Job? = null
    private var toastJob: Job? = null
    private var graceJob: Job? = null
    private val senders = HashMap<Lamp, Job>()
    private val queued = HashMap<Lamp, Send>()
    private val era = HashMap<Lamp, Int>()                       // goes up when a mode takes a lamp over
    private var modeJob: Job? = null                             // lamp commands wait for it, so they land after the mode
    private var modeRun = 0                                      // a reply to an older tap, or to one since undone, says nothing
    /**
     * The colour HomeBot last took for a lamp, until the lamp reports one. Without it, dimming just after a
     * colour change would send the colour again, and that switches the corner lamp off.
     */
    private val accepted = HashMap<Lamp, LampColour>()
    private val colouring = HashSet<Lamp>()                      // a colour is on its way to these
    private var lastSave = 0L

    val memo = HashMap<String, Pair<Any, Long>>()                // reports as last seen
    val fetching = HashSet<String>()                             // questions on their way
    private var heardLive = false                                // only what HomeBot has said is ever saved
    private var greeted = false
    private var socketGreeted = false
    private var heardAt = 0L
    private var extras: Job? = null
    private var warming: Job? = null

    val frozen get() = link == Link.Offline || link == Link.BadKey
    /** Whether pages may ask HomeBot. Not while connecting, or they would ask twice. */
    val canLoad get() = demo || link == Link.Live

    // Connection

    fun start() { val s = vault?.load(); if (s == null) link = Link.Setup else connect(s) }

    fun connect(s: Server) {
        stop()
        demo = false
        if (client != null && client?.server?.origin != s.origin) clear() // never show one server's home as another's
        client = HomeClient(s)
        restore()
        if (link != Link.Offline) link = Link.Connecting
        loop = scope.launch { run() }
    }

    fun stop() { loop?.cancel(); loop = null; graceJob?.cancel(); graceJob = null; extras?.cancel(); warming?.cancel() }

    /** The app is about to sleep, and may not wake: keep what is known. */
    fun background() { save(); disk?.flush(); stop() }

    fun resume() {
        val c = client ?: return
        if (demo || loop != null) return
        Speed.start(Speed.Wait.Resume)
        // After a while away, nothing that was running then may be shown as running now.
        lastSeen?.let { at ->
            if (nowMs() - at > 60_000) {
                entities.values.filter { passed(it, at) }.forEach { entities[it.id] = null }
                cinema.screens = null
                expireTimers()
            }
        }
        connect(c.server)
    }

    fun tryAgain() { if (demo) { link = Link.Live; say("HomeBot is back") } else client?.let { stop(); connect(it.server) } }

    suspend fun check(s: Server): Throwable? = attempt { HomeClient(s).entities() }.exceptionOrNull()

    fun forget() { stop(); vault?.forget(); client = null; demo = false; clear(); disk?.wipe(); link = Link.Setup }

    /** Everything known about a home. */
    private fun clear() {
        adopt(null); entities.clear(); wishes.clear(); coloured.clear(); accepted.clear(); power = emptyList(); lastSeen = null; mode = null; wantedMode = null; before = null
        modes = RoomMode.builtIn; colours = ColourChoice.builtIn; modeRun++
        speakers = emptyList(); hold = null; shelves = null; shelvesProblem = null; comingUp = emptyList(); cinema = CinemaStore(this); kitchen = KitchenStore(this); printerBusy = null
        heardNeeds = null; homeCheck = null; prints = emptyList(); printNow = null; printArt.clear(); printShape = null
        routines = null; routinesTurn++; routinesMissing = false; routinesUnconfirmed = false
        monitorHold = null; playerSeen.clear(); memo.clear(); heardLive = false
    }

    private suspend fun run() {
        var wait = 1000L
        while (true) {
            val c = client ?: return
            greeted = false; socketGreeted = false
            val r = attempt { listen(c) }
            if (r.exceptionOrNull() == HomeError.BadKey) { link = Link.BadKey; return }
            if (greeted) wait = 1000
            dropped()
            delay(wait)
            wait = (wait * 2).coerceAtMost(10_000)
        }
    }

    /**
     * Asks HomeBot what this home has. A HomeBot too old to say has the sample home's devices, and so has one that keeps
     * it from this key. Any other trouble leaves things as they were; with nothing known yet it is thrown, to try again.
     */
    private suspend fun loadLayout(c: HomeClient) {
        val r = attempt { plainJson.read(HomeLayout.serializer(), c.get("/api/home-layout")) }
        val new = r.getOrNull() ?: if (r.lost(404)) HomeLayout.sample else if (r.exceptionOrNull() == HomeError.BadKey) known ?: HomeLayout.sample else known ?: throw HomeError.Unreachable
        if (client?.server == c.server && !demo) adopt(new)
    }

    /** Other lamps than before: nothing asked of the old ones may reach the new. */
    private fun adopt(new: HomeLayout?) {
        if (new == known) return
        val old = lamps; val first = known == null
        known = new
        if (!first && old == lamps) return
        for (l in old) era[l] = (era[l] ?: 0) + 1
        wishes.clear(); queued.clear(); senders.clear(); accepted.clear(); coloured.clear(); colouring.clear()
        before = null; mode = null; modeRun++; wantedMode = null
        // The copies in the app are for the sample home's lamps only.
        val copies = lamps == HomeLayout.sample.lamps
        modes = if (copies) RoomMode.builtIn else emptyList(); colours = if (copies) ColourChoice.builtIn else emptyList()
    }

    /** The socket's first message is the whole home, so nothing is asked for before opening it. */
    private suspend fun listen(c: HomeClient) {
        val inbox = Channel<String>(Channel.UNLIMITED)
        val ws = c.live("/ws/events", object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { inbox.trySend(text) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { inbox.close(HomeError.Unreachable) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); inbox.close(HomeError.Unreachable) }
        })
        heardAt = nowMs()
        try {
            coroutineScope {
                // A slow socket must not hold the screen back: after two seconds, ask plainly as well.
                val plain = launch { delay(2000); if (!greeted) attempt { c.entities().also { if (known == null) loadLayout(c) } }.getOrNull()?.let { if (!greeted && client?.server == c.server) greet(it) } }
                val deadline = launch { delay(8000); if (!socketGreeted) ws.cancel() }
                // A dead Wi-Fi link never reports itself, so ask every 8 seconds and give up after 25 of silence.
                val watch = launch {
                    var n = 0
                    while (true) {
                        ws.send("""{"type":"ping"}""")
                        delay(8000)
                        settle() // a wish runs out even when the lamps say nothing
                        if (++n % 38 == 0) { readHome(); readExtras() } // about every five minutes
                        if (nowMs() - heardAt > 25_000) { ws.cancel(); break }
                    }
                }
                try {
                    for (text in inbox) {
                        heardAt = nowMs()
                        // Read away from the screen, one at a time, so the order holds.
                        val (all, one) = withContext(Dispatchers.Default) {
                            val m = runCatching { plainJson.parseToJsonElement(text) }.getOrNull()
                            m["entities"].list?.mapNotNull(Entity::of) to Entity.of(m["entity"])
                        }
                        if (all != null) { socketGreeted = true; if (known == null) loadLayout(c); greet(all); continue } // nothing can be drawn before the layout
                        one?.let(::hear)
                        if (greeted) came()
                        settle()
                    }
                } finally { plain.cancel(); deadline.cancel(); watch.cancel() }
            }
        } catch (e: HomeError) {
            // Only a plain request can say the key is wrong: a refused socket looks the same whatever the reason.
            if (!greeted) c.entities().also { if (known == null) loadLayout(c) }.let { if (client?.server == c.server) greet(it) }
            throw e
        } finally { ws.cancel() }
    }

    /** The whole home, however it came. The first of a connection also sends for everything else. */
    private fun greet(all: List<Entity>) {
        take(all)
        heardLive = true
        if (link == Link.Offline) say("HomeBot is back")
        came()
        if (greeted) return
        greeted = true
        Speed.done(Speed.Wait.Resume); showing()
        readHome()
        readExtras()
        if (!prefetches) return
        warming?.cancel()
        warming = scope.launch { delay(1500); prefetch() } // the first screen goes first
    }

    private fun hear(one: Entity) {
        if (one.id.startsWith("media_player.")) playerSeen[one.id] = nowMs()
        noticeDoor(one); learnColour(one)
        entities[one.id] = one // most messages change nothing, and then nothing is redrawn
    }

    /** What this home has, then what goes with it: the modes and colours are for its lamps. */
    private fun readHome() { val c = client ?: return; scope.launch { attempt { loadLayout(c) }; launch { loadModes() }; launch { loadColours() } } }

    /** The slower readings, side by side and apart from the ping. */
    private fun readExtras() {
        extras?.cancel()
        extras = scope.launch { launch { loadPower() }; launch { loadNeeds() }; launch { loadCheck() } }
    }

    /** The first content is on the screen. */
    fun showing() { if (!entities.isEmpty) Speed.done(Speed.Wait.Launch) }

    private fun came() {
        graceJob?.cancel(); graceJob = null
        val t = nowMs()
        if (t - (lastSeen ?: 0) > 1000) lastSeen = t
        if (link != Link.Live) link = Link.Live
        if (t - lastSave > 60_000) save()
    }

    /** HomeBot restarts now and then; only call it offline when it stays away. */
    private fun dropped() {
        if (graceJob != null || link == Link.Offline) return
        graceJob = scope.launch { delay(5000); link = Link.Offline }
    }

    /** "Welcome me back" on the rest screen: the next time the room door opens, the room lights up and says hello. Once. */
    var expecting by mutableStateOf(false)
    var arrived by mutableStateOf<Long?>(null); private set
    fun noticeDoor(new: Entity) { if (expecting && new.id == layout.sensors["door"] && new.on && entities[new.id]?.state == "off") arrive() }
    fun arrive(hour: Int = LocalTime.now().hour) {
        expecting = false; arrived = nowMs()
        if ((hour >= 17 || hour < 6) && lampsOn == 0) modes.firstOrNull { it.id == "bright" }?.let(::run)
    }
    /** Whoever lives here, as HomeBot names them. */
    val person: String? get() = entities.starting("person.").filter { it.id != "person.owner" }.mapNotNull { it.name }.minOrNull()?.substringBefore(" ")?.lowercase()?.capital()

    /** Which kind of light each lamp last switched to: true is a colour, false is a white. */
    private val coloured = HashMap<Lamp, Boolean>()
    private fun learnColour(new: Entity) {
        val lamp = lamp(new.id) ?: return
        val old = entities[new.id] ?: return
        val white = Lamp.kelvin(new); val rgb = Lamp.rgb(new)
        val whiteChanged = white != Lamp.kelvin(old); val rgbChanged = rgb != Lamp.rgb(old)
        if (whiteChanged || rgbChanged) accepted.remove(lamp)
        if (whiteChanged) coloured[lamp] = white == null else if (rgbChanged && rgb != null) coloured[lamp] = true
    }
    private fun reported(lamp: Lamp): LampState? = entities[lamp.entity]?.let { lamp.state(it, coloured[lamp], colours) }

    private fun take(all: List<Entity>) {
        all.forEach(::learnColour)
        for (e in all) if (e.id.startsWith("media_player.") && entities[e.id] != e) playerSeen[e.id] = nowMs()
        entities.replace(all)
        settle()
    }

    /** Drop a wish once the lamp reports the same thing, or when its time is up. */
    private fun settle() {
        for ((lamp, w) in wishes.toMap())
            if (w.until < nowMs() || (lamp !in queued && lamp !in senders && matches(reported(lamp), w.state, lamp))) wishes.remove(lamp)
        mode?.let { id -> if (modes.firstOrNull { it.id == id }?.let(::stillShows) != true) mode = null }
    }

    /** Whether every lamp still looks the way the mode left it. */
    private fun stillShows(m: RoomMode) = m.lamps.all { want ->
        val lamp = lamp(want.entity) ?: return@all true
        val now = state(lamp) ?: return@all true
        val then = want.state(lamp, now, range(lamp), colours)
        now.on == then.on && (!then.on || !lamp.dims || (abs(now.percent - then.percent) <= 3 && now.colour == then.colour))
    }
    private fun range(lamp: Lamp) = entities[lamp.entity]?.let(Lamp::kelvinRange) ?: 2500..6500
    private fun matches(a: LampState?, b: LampState, lamp: Lamp): Boolean {
        if (a == null || a.on != b.on) return false
        return !b.on || !lamp.dims || (abs(a.percent - b.percent) <= 1 && a.colour.looksLike(b.colour))
    }

    // Lamps

    fun state(lamp: Lamp): LampState? = wishes[lamp]?.state ?: reported(lamp)
    val lampsOn get() = lamps.count { state(it)?.on == true }
    val summary: String get() = when {
        frozen -> "HomeBot is offline"
        link == Link.Connecting && entities.isEmpty -> "Connecting…"
        else -> { val open = doorText == "Open"; lampWords(lampsOn, lamps.size)?.let { it + if (open) ", door open" else "" } ?: if (open) "Door open" else if (known == null) "Connecting…" else "Connected" }
    }
    fun toggle(lamp: Lamp) = change(lamp) { it.copy(on = !it.on) }
    fun dim(lamp: Lamp, percent: Int) = change(lamp) { if (percent > 0) it.copy(on = true, percent = percent) else it.copy(on = false) }
    /** The lamps that take a colour. */
    val paintable get() = lamps.filter { l -> l.dims && colours.any { it.look(l) != null } }
    /** Each lamp gets its own colour of the choice. */
    fun paint(lamps: List<Lamp>, choice: ColourChoice) {
        val painted = lamps.filter { it.dims && choice.look(it) != null && state(it) != null }
        for (l in painted) change(l) { it.copy(on = true, colour = LampColour.Choice(choice.id)) }
        if (painted.isNotEmpty() && choice.quietsCorner) for (l in this.lamps) if (l.isAccent && l !in painted) change(l) { it.copy(on = false) }
    }
    fun swatch(lamp: Lamp) = colours.swatch(state(lamp)?.colour ?: LampColour.Choice("warm"), lamp)

    // Modes

    private suspend fun loadModes() {
        val r = attempt { get(Asks.modes).modes }
        if (r.lost(404)) { drop(Asks.modes); modes = RoomMode.builtIn } else { val l = r.getOrNull() ?: return; if (modes != l) modes = l }
        settle()
    }
    private suspend fun loadColours() {
        val r = attempt { get(Asks.colours).colours }
        if (r.lost(404)) { drop(Asks.colours); colours = ColourChoice.builtIn } else { val l = r.getOrNull() ?: return; if (colours != l) colours = l }
        settle()
    }

    /** One request; HomeBot sets the lamps. The screen shows the result at once. */
    fun run(m: RoomMode) {
        if (frozen) return
        val air = if (m.purifier != null && purifier?.on == true) airMode else null
        remember(air)
        modeRun++
        val wanted = LinkedHashMap<Lamp, LampState>()
        val inFlight = ArrayList<Job>()
        for (want in m.lamps) {
            val lamp = lamp(want.entity) ?: continue
            // Nothing queued for this lamp may arrive after the mode.
            era[lamp] = (era[lamp] ?: 0) + 1
            queued.remove(lamp)
            senders.remove(lamp)?.let(inFlight::add)
            val now = state(lamp) ?: continue
            val new = want.state(lamp, now, range(lamp), colours)
            wanted[lamp] = new
            if (demo) apply(new, lamp) else wishes[lamp] = Wish(new, nowMs() + 45_000)
        }
        mode = m.id
        say("${m.name} is on", undo = true)
        if (demo) { if (air != null) m.purifier?.let { p -> pretend(layout.purifier.orEmpty()) { it.with("mode" to p) } }; return }
        if (air != null) wantedMode = m.purifier
        val ticket = modeRun; val previous = modeJob
        modeJob = scope.launch { previous?.join(); inFlight.joinAll(); send(m, wanted, ticket) }
    }

    private suspend fun send(m: RoomMode, wanted: Map<Lamp, LampState>, ticket: Int) {
        val c = client ?: return
        /** Lamps you have touched since are left to their own commands. */
        fun untouched() = wanted.keys.filter { it !in queued && it !in senders }
        val got = attempt { plainJson.read(ModeReply.serializer(), c.post("/api/modes/${m.id}", seconds = 30)) }
        val r = got.getOrNull()
        if (r != null) {
            val failed = wanted.keys.filterTo(HashSet()) { lamp -> r.failed.any { isName(it, lamp) } }
            // A lamp keeps reporting an old colour after it goes white, so remember which it is now.
            for ((lamp, s) in wanted) if (s.on && lamp.dims && lamp !in failed && r.status != "failed") { coloured[lamp] = false; accepted[lamp] = s.colour }
            if (ticket != modeRun) return
            // Not on, and no name we know: show every lamp as it really is.
            val unsure = r.status == "failed" || (r.active == null && failed.isEmpty())
            for (lamp in untouched()) if (unsure || lamp in failed) wishes.remove(lamp) else wishes[lamp]?.let { wishes[lamp] = it.copy(until = nowMs() + 16_000) }
            if (r.active == null) mode = null
            if (r.status == "failed") { wantedMode = null; say("${m.name} didn’t respond") }
            else if (r.failed.isNotEmpty()) say("${m.name} is on, but ${r.failed.spoken()} didn’t respond", undo = true)
            settle()
            val p = m.purifier
            if (p != null && wantedMode == p) scope.launch { delay(6000); if (modeRun == ticket && wantedMode == p) wantedMode = null }
        } else if (got.lost(404)) {
            // An older HomeBot has no modes: send the lamps one by one.
            if (ticket != modeRun) return
            wantedMode = null
            for (lamp in untouched()) queue(Send(wanted.getValue(lamp), emptyMap()), lamp)
        } else {
            if (ticket != modeRun) return
            for (lamp in untouched()) wishes.remove(lamp)
            mode = null; wantedMode = null
            say("${m.name} didn’t respond")
        }
    }

    /** HomeBot names what failed by the device's name, or one made from its id. */
    private fun isName(name: String, lamp: Lamp) = entities[lamp.entity]?.name.equals(name, true) || lamp.entity.substringAfter(".").replace("_", " ").equals(name, true)

    fun allOffOrOn() {
        remember()
        val on = lampsOn > 0
        if (lamps.isEmpty()) return
        for (l in lamps) change(l) { it.copy(on = !on) }
        say(if (lamps.size == 1) "The lamp is ${if (on) "off" else "on"}" else "All lamps are ${if (on) "off" else "on"}", undo = true)
    }

    fun undo() {
        val old = before ?: return
        before = null; toast = null; modeRun++; wantedMode = null
        for ((l, was) in old.lamps) change(l, keepMode = true, exact = was.second) { was.first }
        mode = old.mode
        // A hand-set fan speed ("fan") cannot be asked for again.
        if (old.air in setOf("auto", "silent", "favorite")) setAir(old.air!!, evenIfShown = true)
    }

    private fun remember(air: String? = null) { before = Before(lamps.mapNotNull { l -> state(l)?.let { l to (it to tint(l)) } }.toMap(), mode, air) }

    /** The very white or colour a lit lamp reports, which may sit between the named ones. */
    private fun tint(lamp: Lamp): Map<String, Any?> {
        val now = state(lamp)
        if (!lamp.dims || now?.on != true) return emptyMap()
        val e = entities[lamp.entity]
        if (wishes[lamp] == null && e != null)
            return if (colours.isColour(now.colour, lamp)) Lamp.rgb(e)?.let { mapOf("rgb_color" to it) } ?: emptyMap() else Lamp.kelvin(e)?.let { mapOf("color_temp_kelvin" to it) } ?: emptyMap()
        // Still waiting for the lamp: a colour of no name is only known from here.
        return (now.colour as? LampColour.Other)?.rgb?.let { mapOf("rgb_color" to it) } ?: emptyMap()
    }

    private fun change(lamp: Lamp, keepMode: Boolean = false, exact: Map<String, Any?>? = null, edit: (LampState) -> LampState) {
        val old = state(lamp)
        if (frozen || old == null) return
        val new = edit(old)
        if (new == old && exact.isNullOrEmpty()) return
        if (!keepMode) mode = null
        if (demo) { apply(new, lamp); return }
        wishes[lamp] = Wish(new, nowMs() + 16_000)
        queue(Send(new, exact), lamp)
    }

    private fun queue(send: Send, lamp: Lamp) {
        queued[lamp] = send
        if (lamp in senders) return
        // One command at a time per lamp, always the newest: a drag never builds up a backlog.
        val mine = era[lamp] ?: 0; val mode = modeJob
        fun current() = (era[lamp] ?: 0) == mine
        senders[lamp] = scope.launch {
            mode?.join()
            while (current()) {
                val next = queued.remove(lamp) ?: break
                val ok = push(next, lamp)
                if (current()) {
                    if (ok) wishes[lamp]?.let { wishes[lamp] = it.copy(until = nowMs() + 16_000) }
                    else if (lamp !in queued) { wishes.remove(lamp); this@HomeStore.mode = null; say("${lamp.name} lamp didn’t respond") }
                }
                delay(150)
            }
            if (current()) { senders.remove(lamp); settle() } // the lamp may have reported while this was sending
        }
    }

    private fun known(lamp: Lamp): LampColour? = accepted[lamp] ?: reported(lamp)?.colour
    private fun colourPending(lamp: Lamp) = lamp in colouring || (lamp.dims && queued[lamp]?.let { it.exact == null && it.state.on && paints(it.state, known(lamp)) } == true)

    private suspend fun push(send: Send, lamp: Lamp): Boolean {
        val c = client ?: return false
        val s = send.state; val path = "/api/entities/${lamp.entity}/"
        // By hand after a colour: the colour must get there first, or it would switch the corner lamp off again.
        if (lamp.isAccent && s.on && send.exact == null) while (lamps.any { it != lamp && colourPending(it) }) delay(50)
        return attempt {
            if (!lamp.dims || !s.on) c.post(path + "action", json("action" to if (s.on) "turn_on" else "turn_off"))
            else {
                val body = body(s, lamp, entities[lamp.entity], if (send.exact == null) known(lamp) else null, colours).toMutableMap()
                if (send.exact != null) { body += send.exact; body["keep_corner"] = true }
                else if ("color_temp_kelvin" in body || "rgb_color" in body) colouring += lamp
                try { c.post(path + "light", toJson(body) as kotlinx.serialization.json.JsonObject) } finally { colouring -= lamp }
                coloured[lamp] = colours.isColour(s.colour, lamp); accepted[lamp] = s.colour
            }
        }.isSuccess
    }

    // Air

    val purifier: Entity? get() = layout.purifier?.let { entities[it] }
    var wantedMode by mutableStateOf<String?>(null); private set
    /** "auto", "silent" or "favorite"; HomeBot calls a hand-set speed "fan". */
    val airMode: String? get() = wantedMode ?: purifier?.attributes["mode"].string?.lowercase()
    val filterNeedsReplacing get() = (purifier?.number("filter_life_remaining") ?: 100.0) <= 5

    fun setAir(mode: String, evenIfShown: Boolean = false) {
        val id = layout.purifier ?: return
        if (frozen || (!evenIfShown && mode == airMode)) return
        if (demo) { pretend(layout.purifier.orEmpty()) { it.with("mode" to mode) }; return }
        wantedMode = mode
        val room = modeJob
        scope.launch {
            room?.join()
            attempt { client?.post("/api/entities/$id/climate", json("mode" to mode)) }.onFailure { say("The purifier didn’t respond") }
            delay(6000)
            if (wantedMode == mode) wantedMode = null
        }
    }
    fun setAirOn(on: Boolean) {
        val id = layout.purifier ?: return
        if (frozen) return
        val s = if (on) "on" else "off"
        if (demo) { pretend(layout.purifier.orEmpty()) { it.copy(state = s) }; return }
        scope.launch { attempt { client?.post("/api/entities/$id/climate", json("state" to s)) }.onFailure { say("The purifier didn’t respond") } }
    }

    // Other readings

    fun watts(id: String): Double? = entities[id]?.takeIf { it.isAvailable }?.number("power")
    val totalWatts: Double? get() = layout.plugs.mapNotNull { watts(it.entity) }.takeIf { it.isNotEmpty() }?.sum()
    val doorText: String get() = layout.sensors["door"]?.let { entities[it] }?.takeIf { it.isAvailable }?.let { if (it.on) "Open" else "Closed" } ?: "No reading"
    val clients: Int? get() = entities["sensor.deco_connected_clients"]?.state?.toDoubleOrNull()?.toInt()
    val roomSensorText: String get() { val id = layout.sensors["temperature"] ?: return "No reading"; return reading(id) ?: if (entities[id] == null) "No reading" else "Offline, check battery" }
    /** How warm it is inside: by the purifier, or else by the room sensor. */
    val inside: Int? get() = if (layout.purifier != null) purifier?.number("temperature")?.roundToInt() else layout.sensors["temperature"]?.let { entities[it] }?.takeIf { it.isAvailable }?.state?.toDoubleOrNull()?.roundToInt()
    fun reading(id: String): String? {
        val e = entities[id]?.takeIf { it.isAvailable } ?: return null
        return e.state.toDoubleOrNull()?.let { "${it.roundToInt()}${if (e.text("unit_of_measurement") == "%") "%" else "°"}" }
    }
    private suspend fun loadPower() {
        val r = attempt { get(Asks.energy) }.getOrNull() ?: return
        val hours = PowerHistory.hours(r.history)
        if (power != hours) power = hours
    }

    // Ask and messages

    fun ask(text: String) {
        val t = text.trim()
        if (t.isEmpty() || asking || frozen) return
        if (demo) { answer = "This is the sample home, so I can’t answer yet."; return }
        asking = true; answer = null
        scope.launch { answer = attempt { client?.ask(t) }.getOrNull() ?: "HomeBot didn’t answer. Try again in a moment."; asking = false }
    }
    fun clearAnswer() { answer = null }

    fun say(text: String, undo: Boolean = false) {
        toast = Toast(text, undo)
        toastJob?.cancel()
        toastJob = scope.launch { delay(if (undo) 6000 else 4000); toast = null }
    }
    fun hush() { toast = null }

    // Last known readings, so the app opens with something to show

    private fun save() {
        val at = lastSeen; val c = client
        if (demo || !heardLive || disk == null || c == null || at == null) return
        lastSave = nowMs()
        // Dated when HomeBot last spoke, not now: going to sleep while offline must not make old readings look new.
        val all = entities.values
        val write = { disk.writeHome(json("at" to at, "origin" to c.server.origin.toString(), "layout" to known?.let { plainJson.encodeToJsonElement(HomeLayout.serializer(), it) }, "entities" to all.map { it.toJson() }).toString().toByteArray()) }
        write()
    }

    private fun expireTimers() { routines?.let { r -> val left = r.copy(timers = r.timers.filter { !it.ended }); if (left != r) routines = left } }

    /** Fills the screens with what was last seen, for whatever is still empty. Quick enough to do before the first frame. */
    private fun restore() {
        val c = client ?: return
        if (demo || disk == null) return
        if (entities.isEmpty) disk.readHome()?.let { d ->
            val s = runCatching { plainJson.parseToJsonElement(String(d)) }.getOrNull()
            val at = s["at"].number?.toLong()
            if (at != null && s["origin"].string == c.server.origin.toString()) { adopt(s["layout"]?.let { l -> runCatching { plainJson.decodeFromJsonElement(HomeLayout.serializer(), l) }.getOrNull() } ?: HomeLayout.sample) // an app that did not save it knew only that home
                take(s["entities"].list.orEmpty().mapNotNull(Entity::of).filter { !passed(it, at) }); lastSeen = at }
        }
        saved(Asks.modes)?.first?.modes?.let { modes = it }
        saved(Asks.colours)?.first?.colours?.let { colours = it }
        if (power.isEmpty()) saved(Asks.energy, 86400.0)?.let { power = PowerHistory.hours(it.first.history) }
        // The rest is not on the first screen, so the first frame does not wait for it.
        scope.launch {
            if (heardNeeds == null) heardNeeds = saved(Asks.needs, 1800.0)?.first?.items
            if (homeCheck == null) homeCheck = saved(Asks.check, 86400.0)?.first
            if (shelves == null) shelves = later(Asks.shelves)?.first
            cinema.restore(later(Asks.cinema, 7 * 86400.0)?.first, later(Asks.titles("all"), 7 * 86400.0)?.first?.titles)
            kitchen.restore(later(Asks.book)?.first, later(Asks.kitchen)?.first)
            if (routines == null) later(Asks.routines, 7 * 86400.0)?.let { (r, at) ->
                // A timer's words ("23:10 tomorrow") only hold on the day they were said.
                val today = java.time.Instant.ofEpochMilli(at).day() == java.time.LocalDate.now()
                if (routines == null) { routines = r.copy(timers = if (today) r.timers.filter { !it.ended && it.due != null } else emptyList()); routinesUnconfirmed = true }
            }
            if (prints.isEmpty()) later(Asks.prints)?.first?.prints?.let { list ->
                if (prints.isEmpty()) prints = list // which one is printing waits for HomeBot
                for (p in list) if (p.picture && p.id !in printArt) later(Asks.picture(p.id))?.let { printArt[p.id] = it.first }
            }
        }
    }
    /** As `saved`, away from the screen. Null too when another server was chosen meanwhile. */
    private suspend fun <T> later(ask: Ask<T>, within: Double = Double.MAX_VALUE): Pair<T, Long>? {
        val c = client
        return withContext(Dispatchers.IO) { saved(ask, within) }.takeIf { client === c && !demo }
    }

    // Questions, see Cache.kt

    /** The answer kept from last time. A file that no longer reads is deleted and forgotten. */
    fun <T> saved(ask: Ask<T>, within: Double = Double.MAX_VALUE): Pair<T, Long>? {
        val origin = client?.server?.origin?.toString() ?: return null
        val kept = (if (demo) null else disk?.read(ask.key, origin)) ?: return null
        if ((nowMs() - kept.at) / 1000.0 > within) return null
        return runCatching { ask.read(kept.data) to kept.at }.getOrElse { disk?.remove(ask.key, origin); null }
    }

    /** Asks HomeBot, and keeps the answer once it has proved readable. An answer for a server that has since been left is dropped. */
    suspend fun <T> get(ask: Ask<T>, keep: Boolean = true): T {
        val c = client ?: throw HomeError.Unreachable
        fetching += ask.key
        try {
            val data = c.get(ask.path, ask.query, ask.seconds)
            val value = withContext(Dispatchers.Default) { ask.read(data) }
            if (client?.server != c.server) throw CancellationException("left")
            if (keep) disk?.write(data, ask.key, c.server.origin.toString())
            return value
        } finally { fetching -= ask.key }
    }
    /** Keeps an answer that came back from a change. */
    fun keep(data: ByteArray, ask: Ask<*>) { if (!demo) client?.let { disk?.write(data, ask.key, it.server.origin.toString()) } }
    fun drop(ask: Ask<*>) { if (!demo) client?.let { disk?.remove(ask.key, it.server.origin.toString()) } }
    /** Whether this was heard in the last few minutes, or is being asked right now. */
    fun isFresh(key: String, seconds: Double = 300.0): Boolean {
        if (key in fetching) return true
        return (client?.let { disk?.age(key, it.server.origin.toString()) } ?: return false) < seconds
    }

    /** A report as it was last seen: from memory, else from disk. */
    @Suppress("UNCHECKED_CAST")
    fun <T : Any> known(s: Source<T>): T? {
        if (demo) return null
        memo[s.id]?.let { (v, at) -> if ((nowMs() - at) / 1000.0 <= s.keep) return v as? T }
        val parts = s.asks.map { saved(it, s.keep) ?: return null }
        val value = runCatching { s.build(parts.map { it.first }) }.getOrNull() ?: return null
        memo[s.id] = value to parts.minOf { it.second }
        return value
    }

    /** A report from HomeBot. Its questions go out together; a part this server does not have is simply empty. */
    suspend fun <T : Any> fetch(s: Source<T>): T {
        if (demo) return s.sample()
        val server = client?.server
        val parts = coroutineScope { s.asks.map { a -> async { attempt { get(a) as Any? } } }.awaitAll() }
        val failure = parts.firstNotNullOfOrNull { it.exceptionOrNull() }
        if (failure != null && parts.all { it.isFailure }) throw failure
        val value = try { s.build(parts.map { it.getOrNull() }) } catch (e: Exception) { throw failure ?: e } // why it could not be built is what matters
        if (client?.server != server) throw CancellationException("left") // left or forgotten meanwhile
        memo[s.id] = value to nowMs()
        return value
    }

    // Sample home

    fun startDemo(offline: Boolean = false, busy: Boolean = false) {
        stop(); client = null; clear(); demo = true; adopt(HomeLayout.sample)
        homeCheck = Demo.check; take(Demo.entities + if (busy) Demo.busy else emptyList()); speakers = Demo.speakers; shelves = Demo.shelves; comingUp = Demo.shelves.crates[1].songs
        cinema.sample(Demo.cinema, Demo.films, Demo.screens(busy)); kitchen.sample(); power = Demo.power(); heardNeeds = Demo.needs
        routines = Demo.routines(); prints = Demo.prints(); printNow = if (busy) prints.first().id else null; printArt.putAll(Demo.printArt())
        lastSeen = nowMs() - if (offline) 480_000 else 0
        link = if (offline) Link.Offline else Link.Live
    }
    /** Back to the real home, if this phone knows one. */
    fun leaveDemo() { demo = false; clear(); link = Link.Setup; start() }
    fun pretend(id: String, edit: (Entity) -> Entity) { if (demo) entities[id]?.let { entities[id] = edit(it) } }
    private fun apply(s: LampState, lamp: Lamp) {
        val e = entities[lamp.entity] ?: return
        var new = e.copy(state = if (s.on) "on" else "off")
        if (lamp.dims) {
            new = new.with("brightness" to Lamp.brightnessValue(s.percent, Lamp.usesByteScale(e)))
            if (s.colour is LampColour.Choice) new = new.with("color_temp" to null, "color_temp_kelvin" to colours.kelvin(s.colour, lamp, Lamp.kelvinRange(e)), "rgb_color" to colours.look(s.colour, lamp)?.rgb) // a colour of no name stays as it was
        }
        entities[lamp.entity] = new
        wishes.remove(lamp)
    }

    companion object {
        /** "Two lamps on", or null for a home without lamps. */
        fun lampWords(on: Int, all: Int): String? {
            fun word(n: Int) = listOf("no", "one", "two", "three", "four", "five").getOrElse(n) { "$n" }
            return when {
                all == 0 -> null
                all == 1 -> if (on == 0) "Lamp off" else "Lamp on"
                on == 0 -> "All lamps off"
                on == 1 -> "One lamp on"
                on == all -> if (all == 2) "Both lamps on" else "All ${word(all)} lamps on"
                else -> "${word(on).capital()} lamps on"
            }
        }
        /** What must not be shown from memory: a song that was playing then, a print that has ended since. */
        fun passed(e: Entity, since: Long, now: Long = nowMs()): Boolean {
            if (e.id.startsWith("media_player.")) return e.state == "playing"
            if (e.id != "sensor.printer_status") return false
            val p = Printer.of(e)
            return p.isPrinting && !p.isPaused && now - since > maxOf(10, p.minutesLeft) * 60_000L
        }
        /** Only a change to a named colour is ever sent, so dimming never disturbs a colour set elsewhere. */
        fun paints(s: LampState, was: LampColour?) = s.colour is LampColour.Choice && was != s.colour
        fun body(s: LampState, lamp: Lamp, e: Entity?, was: LampColour?, colours: List<ColourChoice> = ColourChoice.builtIn): Map<String, Any?> = buildMap {
            put("state", "on"); put("brightness", Lamp.brightnessValue(s.percent, e?.let(Lamp::usesByteScale) ?: false))
            if (paints(s, was)) {
                val k = colours.kelvin(s.colour, lamp, e?.let(Lamp::kelvinRange) ?: 2500..6500)
                if (k != null) put("color_temp_kelvin", k) else colours.look(s.colour, lamp)?.rgb?.let { put("rgb_color", it) }
            }
        }
    }
}

fun List<String>.spoken(): String = if (size < 2) firstOrNull().orEmpty() else dropLast(1).joinToString(", ") + " and " + last()

/** How long the waits are: `adb logcat -s HomeBotSpeed`. Times and page names only, nothing about the home. */
object Speed {
    enum class Wait { Launch, Resume, Page }
    private val running = HashMap<Wait, Pair<Long, String>>()
    fun start(w: Wait, page: String = "", at: Long = System.nanoTime()) { running[w] = at to page }
    fun waiting(w: Wait) = w in running
    /** Says how long it took, once. */
    fun done(w: Wait) {
        val (since, what) = running.remove(w) ?: return
        val name = when (w) { Wait.Launch -> "launch to content"; Wait.Resume -> "resume to live"; Wait.Page -> "page $what to content" }
        Log.i("HomeBotSpeed", "$name: ${(System.nanoTime() - since) / 1_000_000} ms")
    }
}
