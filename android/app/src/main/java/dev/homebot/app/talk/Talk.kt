package dev.homebot.app.talk

import android.content.Context
import android.util.Base64
import androidx.compose.runtime.*
import dev.homebot.app.home.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonElement
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.log10
import kotlin.math.max

/** Something the assistant put on the screen. */
@Immutable
data class TalkCard(val id: String, val kind: Kind) {
    @Immutable data class Item(val label: String, val value: String? = null, val detail: String? = null, val symbol: String? = null, val number: Double? = null)
    @Immutable data class Title(val name: String, val imdb: String? = null, val year: Int? = null, val rating: Double? = null, val series: Boolean = false, val episode: String? = null, val minutesLeft: Int? = null, val saved: Boolean = false)
    @Immutable data class Point(val at: Instant, val value: Double?)
    sealed interface Kind
    data class Devices(val ids: List<String>) : Kind
    data object Music : Kind
    data object Printer : Kind
    data object Camera : Kind
    data class Titles(val title: String, val list: List<Title>) : Kind
    data class Shown(val title: String, val layout: String, val items: List<Item>, val colour: String?, val note: String) : Kind
    data class Chart(val what: String, val range: String, val points: List<Point>, val unit: String, val headline: Double?, val before: Double?) : Kind

    /** The colour the whole screen leans to while this card is the newest. */
    val tint: Long get() = when (kind) {
        is Devices -> if (kind.ids.any { it.startsWith("fan.") }) 0x1C9FD0 else if (kind.ids.any { it.startsWith("light.") || "lamp" in it }) 0xFF9A4D else 0x5B7CFF
        Music -> 0xE0428F
        Printer, Camera -> 0x2FBBA8
        is Titles -> 0xC04BE8
        is Chart -> if (kind.what == "power") 0x36B58F else 0x1C9FD0
        is Shown -> mapOf("blue" to 0x3F7BFFL, "violet" to 0x8A5CFFL, "green" to 0x2FB27FL, "orange" to 0xFF8F4DL, "pink" to 0xF0569AL, "teal" to 0x19A7B8L)[kind.colour] ?: Talk.CALM
    }

    companion object {
        fun of(id: String, j: JsonElement?): TalkCard? {
            val kind: Kind = when (j["kind"].string) {
                "devices" -> Devices(j["entities"].list.orEmpty().mapNotNull { it.string }.ifEmpty { return null })
                "music" -> Music; "printer" -> Printer; "camera" -> Camera
                "titles" -> Titles(j["title"].string ?: "Films and series", j["titles"].list.orEmpty().mapNotNull { t ->
                    val s = t["season"].int(); val e = t["episode"].int()
                    Title(t["title"].string ?: return@mapNotNull null, t["imdb_id"].string, t["year"].int(), t["rating"].number, t["type"].string == "series", if (s != null && e != null) "Season $s, episode $e" else null, t["minutes_left"].int(), t["on_server"].bool == true)
                }.ifEmpty { return null })
                "shown" -> Shown(j["title"].string ?: return null, j["layout"].string ?: "list", j["items"].list.orEmpty().mapNotNull { x -> Item(x["label"].string ?: return@mapNotNull null, x["value"].string, x["detail"].string, x["symbol"].string, x["number"].number) }.ifEmpty { return null }, j["colour"].string, j["note"].string ?: "")
                "chart" -> Chart(j["what"].string ?: "", j["range"].string ?: "week", j["points"].list.orEmpty().mapNotNull { p -> p["at"].number?.let { Point(instant(it), p["value"].number) } }.also { if (it.size < 2) return null }, j["unit"].string ?: "", j["headline"].number, j["before"].number)
                else -> return null
            }
            return TalkCard(id, kind)
        }
    }
}

/** How loud things are right now; read by the animation on every frame. */
class TalkLevel {
    @Volatile var mic = 0f
    @Volatile var voice = 0f
    @Volatile var happyUntil = 0L
    companion object {
        /** 0 for silence to 1 for a raised voice, from 16-bit sound. */
        fun loudness(d: ByteArray, from: Int = 0, to: Int = d.size): Float {
            var sum = 0.0; var n = 0; var i = from
            while (i + 1 < to) { val f = ((d[i].toInt() and 255) or (d[i + 1].toInt() shl 8)) / 32768.0; sum += f * f; n++; i += 2 }
            return if (n == 0) 0f else ((10 * log10(max(sum / n, 1e-9)) + 48) / 36).toFloat().coerceIn(0f, 1f)
        }
    }
}

/** One spoken conversation: the link to HomeBot, what is on the screen, and what she is doing. */
@Stable
class Talk(private val context: Context, private val home: HomeStore, private val makeSound: () -> TalkSound = { TalkAudio(context) }) {
    sealed interface Phase { data object Connecting : Phase; data object Listening : Phase; data object Thinking : Phase; data object Speaking : Phase; data class Over(val why: String) : Phase }
    data class Ask(val id: String, val text: String)
    companion object {
        const val CALM = 0x6A5CFFL
        fun doing(tool: String, args: JsonElement?): String = when (tool) {
            "home_control" -> args["device"].string?.let { "Setting $it" } ?: "Changing the room"
            "home_state", "now" -> "Looking around the house"
            "home_history" -> "Reading the records"
            "cinema_find" -> "Looking through films"
            "cinema_mine" -> "Checking your Cinema"
            "cinema_get" -> if (args["action"].string == "save") "Saving it" else "Talking to Cinema"
            "music" -> if (args["action"].string == "play") "Finding music" else "Music"
            "printer" -> "Checking the printer"
            "room_camera" -> "Taking a look"
            "memory" -> "Remembering"
            else -> "Working on it"
        }
    }

    var open by mutableStateOf(false); private set
    var phase by mutableStateOf<Phase>(Phase.Connecting); private set
    var name by mutableStateOf("HomeBot"); private set
    var heard by mutableStateOf(""); private set
    var said by mutableStateOf(""); private set
    var cards by mutableStateOf<List<TalkCard>>(emptyList()); private set // newest first
    var ask by mutableStateOf<Ask?>(null); private set
    var work by mutableStateOf<String?>(null); private set
    var micProblem by mutableStateOf<String?>(null); private set
    var muted by mutableStateOf(false); private set
    var eyes by mutableStateOf(false); private set // the phone's camera is on
    var eyesProblem by mutableStateOf<String?>(null)
    var sampleSight by mutableStateOf(false); private set // the sample home has no camera
    val seeing get() = eyes || sampleSight
    val level = TalkLevel()

    private val scope = home.scope
    private var sound: TalkSound? = null
    private var socket: WebSocket? = null
    private var ticker: Job? = null
    private val words = ArrayDeque<Pair<Long, String>>() // speech arrives early; its words wait for the voice
    private val tools = LinkedHashMap<String, String>()
    private var waiting = false // they have spoken and no answer has started
    private var newTurn = true
    private var replied = false

    val tint get() = cards.firstOrNull()?.tint ?: CALM
    val isOver get() = phase is Phase.Over

    fun begin() { if (home.demo) startDemo(true) else start() }

    fun start() {
        end(); reset(); open = true; phase = Phase.Connecting
        val client = home.client
        if (client == null) { phase = Phase.Over("HomeBot isn’t connected."); return }
        val s = makeSound(); sound = s
        socket = client.live("/api/live", object : WebSocketListener() {
            // One queue for sound and words alike, so that they stay in order.
            private fun on(ws: WebSocket, act: () -> Unit) { scope.launch(Dispatchers.Main) { if (socket === ws) act() } }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = on(webSocket) { waiting = false; replied = true; sound?.play(bytes.toByteArray()) }
            override fun onMessage(webSocket: WebSocket, text: String) { val m = runCatching { plainJson.parseToJsonElement(text) }.getOrNull() ?: return; on(webSocket) { take(m) } }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = on(webSocket) { lost() }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); on(webSocket) { lost() } }
        })
        ticker = scope.launch { while (true) { tick(); delay(50) } }
        listen()
    }
    private fun lost() { if (!isOver) finish(if (phase == Phase.Connecting) "HomeBot didn’t answer. It may need its talk update." else "The connection to HomeBot dropped.") }

    /** Starts the microphone; again once it has been allowed. */
    fun listen() {
        val s = sound ?: return; val ws = socket ?: return
        micProblem = s.start { d -> if (socket === ws && phase != Phase.Connecting && !isOver) { level.mic = if (muted) 0f else TalkLevel.loudness(d); ws.send((if (muted) ByteArray(d.size) else d).toByteString()) } } // silence, so a sentence cut off by the button still ends
    }

    fun close() { end(); open = false }

    private fun end() {
        ticker?.cancel(); ticker = null
        val ws = socket; socket = null; ws?.close(1000, null)
        sound?.stop(); sound = null
        eyes = false; sampleSight = false; level.mic = 0f; level.voice = 0f
    }
    private fun reset() {
        heard = ""; said = ""; cards = emptyList(); ask = null; work = null; micProblem = null; eyesProblem = null; muted = false; level.happyUntil = 0
        words.clear(); tools.clear(); waiting = false; newTurn = true; replied = false
    }

    fun toggleEyes() { if (seeing) { eyes = false; sampleSight = false } else if (socket == null) sampleSight = true else { eyesProblem = null; eyes = true } }
    fun stopEyes(why: String?) { eyes = false; eyesProblem = why }
    /** One small picture a second. Nothing is saved. */
    fun look(jpeg: ByteArray) { if (eyes && phase != Phase.Connecting && !isOver) send("type" to "look", "jpeg" to Base64.encodeToString(jpeg, Base64.NO_WRAP)) }
    fun toggleMute() { muted = !muted; if (muted) level.mic = 0f }
    fun type(text: String) { val t = text.trim(); if (t.isNotEmpty() && !isOver) send("type" to "text", "text" to t) }
    fun answer(yes: Boolean) { val a = ask ?: return; ask = null; send("type" to "confirm", "id" to a.id, "yes" to yes) }
    private fun send(vararg m: Pair<String, Any?>) { socket?.send(json(*m).toString()) }

    fun take(m: JsonElement) {
        val text = m["text"].string ?: ""
        when (m["type"].string) {
            "ready" -> { name = m["name"].string ?: name; phase = Phase.Listening }
            "heard" -> {
                if (newTurn || replied || m["whole"].bool == true) { heard = ""; newTurn = false; replied = false; said = ""; words.clear() }
                heard += text; waiting = true
            }
            "said" -> { replied = true; waiting = false; words += (nowMs() + ((sound?.pending ?: 0.0) * 1000).toLong()) to text }
            "interrupted" -> { sound?.hush(); words.clear() }
            "turn" -> { newTurn = true; waiting = false }
            "tool" -> {
                val id = m["id"].string ?: return
                if (m["state"].string == "running") tools[id] = doing(m["name"].string ?: "", m["args"]) else { tools.remove(id); if (m["state"].string == "done") level.happyUntil = nowMs() + 1600 }
                work = tools.values.firstOrNull()
            }
            "card" -> show(TalkCard.of(m["id"].string ?: return, m["card"]) ?: return)
            "confirm" -> ask = Ask(m["id"].string ?: "", text)
            "confirmed" -> if (ask?.id == m["id"].string) ask = null
            "error" -> finish(text)
            "closed" -> when (m["why"].string) { "goodbye" -> close(); "quiet" -> finish("It went quiet, so I stopped listening."); else -> finish("That was a long talk. Start again to carry on.") }
        }
    }
    private fun show(new: TalkCard) {
        var c = new; val old = cards.firstOrNull { it.id == c.id }?.kind
        if (c.kind is TalkCard.Devices && old is TalkCard.Devices) c = c.copy(kind = TalkCard.Devices((c.kind as TalkCard.Devices).ids.let { n -> n + old.ids.filter { it !in n } }))
        cards = (listOf(c) + cards.filter { it.id != c.id }).take(4)
    }
    private fun finish(why: String) { end(); ask = null; work = null; phase = Phase.Over(why) }

    /** Twenty times a second: which words have been spoken by now, and what she is doing. */
    private fun tick() {
        val t = nowMs(); val s = sound
        while (words.isNotEmpty() && words.first().first <= t) said += words.removeFirst().second
        level.voice = s?.voiceLevel ?: 0f
        if (phase != Phase.Connecting && !isOver) { val now = if ((s?.pending ?: 0.0) > 0) Phase.Speaking else if (waiting || tools.isNotEmpty()) Phase.Thinking else Phase.Listening; if (now != phase) phase = now }
    }

    /** The sample home has no Gemini: a short scene, spoken in captions only. */
    fun startDemo(lamps: Boolean = false, scene: String = "lamp") {
        if (lamps) { home.dim(Lamp.Bedside, 15); home.dim(Lamp.Table, 20); home.paint(listOf(Lamp.Bedside, Lamp.Table), ColourChoice.builtIn[0]) }
        end(); reset(); open = true; name = "HomeBot"; phase = Phase.Listening
        fun speak(h: String, s: String, v: Float = 0.4f) { heard = h; said = s; phase = Phase.Speaking; level.voice = v }
        fun I(l: String, v: String? = null, d: String? = null, s: String? = null) = TalkCard.Item(l, v, d, s)
        when (scene) {
            "lamp" -> { speak("Make it cosy in here", "Done. Both lamps are low and warm now.", 0.55f); level.happyUntil = Long.MAX_VALUE; show(TalkCard("devices", TalkCard.Devices(listOf("light.bedside", "light.table_lamp", "switch.corner_lamp")))) }
            "recipe" -> { speak("How do I make masala chai?", "Crush the spices, simmer them with the tea leaves, then add milk and let it rise once."); show(TalkCard("chai", TalkCard.Shown("Masala chai for two", "steps", listOf(
                I("Crush the spices", "1 min", "Ginger, four cardamom pods, two cloves"), I("Simmer with water", "4 min", "One and a half cups, two spoons of tea"), I("Add milk and sugar", "3 min", "One cup of milk, let it rise once"), I("Strain and serve")), "orange", "About eight minutes in all"))) }
            "chart" -> { speak("How much power did my desk use this week?", "Seven and a half units, a bit less than last week.", 0.3f)
                show(TalkCard("tiles", TalkCard.Shown("Where it went", "tiles", listOf(I("Desk", "5.1 kWh", null, "lamp.table"), I("Workstation", "2.5 kWh", null, "bolt")), "green", "")))
                show(TalkCard("chart", TalkCard.Chart("power", "week", listOf(1.1, 1.4, 0.9, 1.6, 1.2, 1.0, 0.4).mapIndexed { i, v -> TalkCard.Point(LocalDate.now().minusDays(6L - i).atStartOfDay(ZoneId.systemDefault()).toInstant(), v) }, "kWh", 7.6, 8.8))) }
            "film" -> { heard = "Download Interstellar"; said = "It isn’t on the server yet. Shall I download it?"; ask = Ask("x", "download it to the server and use disk space")
                show(TalkCard("film", TalkCard.Titles("Films and series", listOf(TalkCard.Title("Interstellar", "tt0816692", 2014, 8.5), TalkCard.Title("The Science of Interstellar", null, 2014, 6.9))))) }
            "bed" -> { speak("If I print it again, what would you improve?", "A finer layer for the hair, and the seam at the back."); show(TalkCard("camera", TalkCard.Camera))
                show(TalkCard("tips", TalkCard.Shown("Next time", "list", listOf(I("Layer height", "0.12 mm", "Smoother curves on the hair"), I("Seam", "Back", "Out of sight"), I("Supports", "Tree", "Under the arms and the boat")), "teal", ""))) }
            "look" -> { speak("What do you think of my room?", "The yellow chair is my favourite part."); sampleSight = true }
            "thinking" -> { heard = "What’s left on the printer?"; phase = Phase.Thinking; work = "Checking the printer" }
            else -> level.mic = 0.35f
        }
    }
}
