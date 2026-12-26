package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

@Immutable
data class Monitor(val on: Boolean, val brightness: Int, val volume: Int, val muted: Boolean, val input: String, val macInput: String, val note: String?) {
    val showsMac get() = input == macInput
    val showsXbox get() = input == XBOX && !showsMac
    val source get() = if (showsMac) "Mac" else if (showsXbox) "Xbox" else input
    /** The monitor goes back by itself when nothing is playing on the input it was sent to. */
    val advice: String? get() = note?.let { if (it.startsWith(XBOX)) "The Xbox has no picture, so the monitor went back. Is the Xbox on?" else it }
    companion object { const val XBOX = "HDMI"; const val ID = "switch.monitor" }
}

/** What was just asked for, shown until the monitor catches up; it takes a few seconds. */
data class MonitorHold(val on: Boolean? = null, val brightness: Int? = null, val volume: Int? = null, val muted: Boolean? = null, val input: String? = null, val token: UUID = UUID.randomUUID())

val HomeStore.monitor: Monitor? get() {
    val e = entities[Monitor.ID]?.takeIf { it.isAvailable } ?: return null
    val h = monitorHold
    fun level(k: String) = (e.number(k) ?: 0.0).whole()
    return Monitor(h?.on ?: e.on, h?.brightness ?: level("brightness"), h?.volume ?: level("volume"), h?.muted ?: e.attributes["muted"].bool ?: false, h?.input ?: e.text("input"),
        e.attributes["mac_input"].string ?: "USB-C", if (h?.input == null) e.attributes["input_note"].string else null)
}
val HomeStore.monitorText: String get() = monitor?.let { if (!it.on) "Off" else it.source.ifEmpty { "On" } } ?: "No answer"

fun HomeStore.setMonitorOn(on: Boolean) = tell(if (on) "turn_on" else "turn_off", null, null) { it.copy(on = on) }
fun HomeStore.setMonitorBrightness(v: Int) = tell("set_brightness", "brightness", v) { it.copy(brightness = v) }
fun HomeStore.setMonitorVolume(v: Int) = tell("set_volume", "volume", v) { it.copy(volume = v) }
fun HomeStore.setMonitorMuted(m: Boolean) = tell("set_mute", "muted", m) { it.copy(muted = m) }
fun HomeStore.setMonitorInput(i: String) { if (monitor?.input != i) tell("set_input", "input", i) { it.copy(input = i) } }

/** One command at a time, and only the newest of each kind: the monitor needs a second or two for each. */
private fun HomeStore.tell(action: String, key: String?, value: Any?, edit: (MonitorHold) -> MonitorHold) {
    if (frozen || monitor == null) return
    if (demo) { pretend(Monitor.ID) { if (key != null) it.with(key to value) else it.copy(state = if (action == "turn_on") "on" else "off") }; return }
    monitorHold = edit(monitorHold ?: MonitorHold()).copy(token = UUID.randomUUID())
    val kind = key ?: "power"
    monitorQueue.removeAll { it.first == kind }
    monitorQueue.add(Triple(kind, action, if (key == null) emptyMap() else mapOf(key to value)))
    if (monitorJob != null) return
    monitorJob = scope.launch {
        while (monitorQueue.isNotEmpty()) {
            val (_, a, params) = monitorQueue.removeAt(0)
            attempt { client?.post("/api/entities/${Monitor.ID}/action", json("action" to a, "params" to params)) }.onFailure { if (monitorQueue.isEmpty()) monitorHold = null; say("The monitor didn’t respond") }
        }
        monitorJob = null
        val token = monitorHold?.token ?: return@launch
        delay(6000)
        if (monitorHold?.token == token) monitorHold = null
    }
}
