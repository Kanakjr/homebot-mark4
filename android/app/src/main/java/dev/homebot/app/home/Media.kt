package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

@Immutable @Serializable
data class Speaker(val id: String? = null, val name: String, val type: String? = null, @SerialName("is_active") val active: Boolean? = null, @SerialName("is_restricted") val restricted: Boolean? = null)
@Serializable data class SpeakersReply(val devices: List<Speaker> = emptyList())

/** What was just asked for, shown until Spotify catches up. */
data class MusicHold(val playing: Boolean? = null, val position: Double? = null, val volume: Int? = null, val shuffle: Boolean? = null, val repeating: String? = null, val speaker: String? = null,
                     val positionAt: Long = nowMs(), val token: UUID = UUID.randomUUID())

@Immutable
data class Player(val id: String, val title: String, val artist: String, val art: String?, val playing: Boolean, val duration: Double, val position: Double, val seen: Long,
                  val volume: Int, val shuffle: Boolean, val repeating: String, val speaker: String) {
    val isSpotify get() = id == SPOTIFY
    fun position(now: Long): Double { val p = if (playing) position + max(0L, now - seen) / 1000.0 else position; return if (duration > 0) min(p, duration) else p }
}
const val SPOTIFY = "media_player.spotify"

@Immutable
data class Printer(val state: String = "offline", val stage: String = "", val job: String = "", val percent: Int = 0, val minutesLeft: Int = 0, val layer: Int = 0, val layers: Int = 0, val speed: Int = 2,
                   val nozzle: Double = 0.0, val nozzleTarget: Double = 0.0, val bed: Double = 0.0, val bedTarget: Double = 0.0, val chamber: Double = 0.0, val trays: List<Tray> = emptyList()) {
    @Immutable data class Tray(val id: Int, val type: String, val colour: Long, val left: Int?, val active: Boolean, val empty: Boolean)
    val isOffline get() = state == "offline"
    val isPaused get() = state == "pause" || state == "paused"
    val isPrinting get() = isPaused || state in setOf("running", "prepare", "slicing")
    /** How much of the model is there. Layers are truer to its height than the share of time. */
    val built: Double get() = (if (layers > 0) layer.toDouble() / layers else percent / 100.0).coerceIn(0.0, 1.0)
    val timeLeft: String get() = if (minutesLeft <= 0) "–" else if (minutesLeft < 60) "$minutesLeft min" else "${minutesLeft / 60} h ${minutesLeft % 60} min"

    companion object {
        fun of(e: Entity?): Printer {
            e ?: return Printer()
            fun int(k: String) = (e.number(k) ?: 0.0).whole()
            fun num(k: String) = e.number(k) ?: 0.0
            return Printer(e.attributes["gcode_state"].string?.lowercase() ?: "offline", e.text("stage"), e.text("subtask_name"), int("progress"), int("remaining_minutes"), int("current_layer"), int("total_layers"), int("speed_level"),
                num("nozzle_temp"), num("nozzle_target"), num("bed_temp"), num("bed_target"), num("chamber_temp"),
                e.attributes["ams_trays"].list.orEmpty().mapIndexed { i, t ->
                    // Some printers add an opacity: only the six colour digits count.
                    Tray(t["id"].int() ?: i, t["type"].string ?: "", (t["color"].string ?: "").trim('#').take(6).toLongOrNull(16) ?: 0x888888, t["remain"].number?.takeIf { it >= 0 }?.toInt(), t["active"].bool ?: false, t["empty"].bool ?: false)
                })
        }
    }
}

// Music

/** Whatever is playing; otherwise the song Spotify has paused. */
val HomeStore.player: Player? get() {
    val all = entities.starting("media_player.").filter { it.text("media_title").isNotEmpty() }
    val e = all.filter { it.state == "playing" }.maxByOrNull { it.id } ?: all.firstOrNull { it.id == SPOTIFY } ?: return null
    val p = Player(e.id, e.text("media_title"), e.text("media_artist"), e.text("entity_picture").takeIf { it.startsWith("https://") }, e.state == "playing", e.number("media_duration") ?: 0.0, e.number("media_position") ?: 0.0,
        playerSeen[e.id] ?: nowMs(), ((e.number("volume_level") ?: 0.5) * 100).whole(), e.attributes["shuffle"].bool ?: false, e.text("repeat"), e.text("device_name").ifEmpty { e.name ?: "" })
    val h = hold ?: return p
    return p.copy(playing = h.playing ?: p.playing, position = h.position ?: p.position, seen = if (h.position != null) h.positionAt else p.seen, volume = h.volume ?: p.volume,
        shuffle = h.shuffle ?: p.shuffle, repeating = h.repeating ?: p.repeating, speaker = h.speaker ?: p.speaker)
}

fun HomeStore.holdMusic(edit: (MusicHold) -> MusicHold) {
    val old = hold ?: MusicHold(); var h = edit(old).copy(token = UUID.randomUUID())
    if (h.position != old.position) h = h.copy(positionAt = nowMs())
    hold = h
    scope.launch { delay(3500); if (hold?.token == h.token) hold = null }
}

fun HomeStore.music(action: String, vararg params: Pair<String, Any?>) {
    if (demo || frozen) return
    val id = player?.id ?: SPOTIFY
    scope.launch { attempt { client?.post("/api/entities/$id/action", json("action" to action, "params" to params.toMap())) }.onFailure { hold = null; say(it.words() ?: "The speaker didn’t accept that") } }
}
private fun HomeStore.demoMusic(edit: (Entity) -> Entity) { pretend(SPOTIFY, edit); playerSeen[SPOTIFY] = nowMs() }

fun HomeStore.playPause() {
    if (frozen) return
    val p = player; val on = p?.playing != true; val at = p?.position(nowMs())
    if (demo) { demoMusic { it.copy(state = if (on) "playing" else "paused").with("media_position" to at) }; return }
    if (p != null) holdMusic { it.copy(playing = on, position = at) }
    music(if (on) "play" else "pause")
}
fun HomeStore.skip(forward: Boolean) {
    if (frozen) return
    if (demo) demoMusic { it.with("media_position" to 0) } else holdMusic { it.copy(position = 0.0) }
    music(if (forward) "next" else "previous")
}
fun HomeStore.seek(seconds: Double) {
    if (frozen) return
    if (demo) demoMusic { it.with("media_position" to seconds) } else holdMusic { it.copy(position = seconds) }
    music("seek", "position" to seconds)
}
fun HomeStore.shuffle() {
    if (frozen) return
    val on = player?.shuffle != true
    if (demo) pretend(SPOTIFY) { it.with("shuffle" to on) } else holdMusic { it.copy(shuffle = on) }
    music("shuffle", "state" to on)
}
fun HomeStore.cycleRepeat() {
    if (frozen) return
    val next = mapOf("off" to "context", "context" to "track")[player?.repeating ?: "off"] ?: "off"
    if (demo) pretend(SPOTIFY) { it.with("repeat" to next) } else holdMusic { it.copy(repeating = next) }
    music("repeat", "state" to next)
}

/** Like the lamps: one request at a time, always the newest. */
fun HomeStore.setVolume(v: Int) {
    if (frozen) return
    if (demo) { pretend(SPOTIFY) { it.with("volume_level" to v / 100.0) }; return }
    holdMusic { it.copy(volume = v) }
    nextVolume = v
    val id = player?.id
    if (volumeJob != null || id == null) return
    volumeJob = scope.launch {
        while (true) {
            val n = nextVolume ?: break
            nextVolume = null
            // HomeBot reads a plain 0 as "not given", so silence is sent as a hair above it.
            val level = if (n == 0) 0.001 else min(1.0, n / 100.0 + 0.001)
            attempt { client?.post("/api/entities/$id/action", json("action" to "volume_set", "params" to mapOf("volume_level" to level))) }.onFailure { hold = null; say("The volume didn’t change") }
            delay(300)
        }
        volumeJob = null
    }
}

suspend fun HomeStore.loadSpeakers() {
    val c = client
    if (demo || frozen || c == null) return
    val s = attempt { plainJson.read(SpeakersReply.serializer(), c.get("/api/spotify/devices")).devices }.getOrNull() ?: return
    if (client?.server == c.server && speakers != s) speakers = s
}
fun HomeStore.play(on: Speaker) {
    val id = on.id
    if (frozen || id == null) return
    speakers = speakers.map { it.copy(active = it.id == id) }
    if (demo) { pretend(SPOTIFY) { it.with("device_name" to on.name) }; return }
    val playing = player?.playing == true
    holdMusic { it.copy(speaker = on.name) }
    scope.launch {
        attempt { client?.post("/api/spotify/transfer", json("device_id" to id, "device_name" to on.name, "play" to playing)) }
            .onFailure { hold = null; say("${on.name} didn’t answer"); loadSpeakers() }
    }
}

// Printer

val HomeStore.printer: Printer get() = Printer.of(entities["sensor.printer_status"])
val HomeStore.chamberLight: Boolean get() = entities["switch.printer_chamber_light"]?.on == true
val HomeStore.printerText: String get() = printer.let { p -> if (p.isPrinting) if (p.isPaused) "Paused" else "${p.percent}% printed" else if (p.isOffline) "Offline" else "Ready" }

/** `label` shows on the page until the printer reports the change. */
fun HomeStore.print(action: String, label: String, entity: String = "sensor.printer_status", vararg params: Pair<String, Any?>) {
    if (frozen || printerBusy != null) return
    if (demo) {
        pretend("sensor.printer_status") {
            when (action) {
                "pause" -> it.with("gcode_state" to "pause"); "resume" -> it.with("gcode_state" to "running"); "stop" -> it.with("gcode_state" to "failed")
                "set_speed" -> it.with("speed_level" to params.first().second); else -> it
            }
        }
        pretend("switch.printer_chamber_light") { if (action == "turn_on") it.copy(state = "on") else if (action == "turn_off") it.copy(state = "off") else it }
        return
    }
    val before = printer; val light = chamberLight
    printerBusy = label
    scope.launch {
        attempt {
            val d = client?.post("/api/entities/$entity/action", json("action" to action, "params" to params.toMap())) ?: throw HomeError.Unreachable
            // HomeBot answers "ok" even when the printer was not reached; the real result is inside.
            if (runCatching { plainJson.parseToJsonElement(String(d)) }.getOrNull()["result"]["success"].bool == false) throw HomeError.Unreachable
            for (i in 0 until 40) { if (printer.state != before.state || printer.speed != before.speed || chamberLight != light) break; delay(250) }
        }.onFailure { say("The printer didn’t respond") }
        printerBusy = null
    }
}
