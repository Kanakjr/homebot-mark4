package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant
import java.util.UUID

/** Something HomeBot starts by itself. The rules live in HomeBot. */
@Immutable @Serializable
data class AutoRoutine(val id: String, val name: String, val symbol: String = "clock", @SerialName("when") val whenText: String = "", val detail: String = "", val on: Boolean,
                       @SerialName("last_run") val lastRun: String? = null, @SerialName("last_result") val lastResult: String? = null) {
    /** "Today 05:30: Turned off: Bedside" */
    val last: String get() { val d = stamp(lastRun); return if (d == null || lastResult == null) "Has not run yet" else "${dayName(d, true)} ${clockText(d)}: $lastResult" }
}
/** `due` is the moment itself, where HomeBot says it. */
@Immutable @Serializable
data class HomeTimer(val id: String, val name: String, val time: String, val due: String? = null) { val ended: Boolean get() = stamp(due)?.let { it <= Instant.now() } ?: false }
@Immutable @Serializable
data class RoutinesReply(val paused: Boolean = false, val routines: List<AutoRoutine>, val timers: List<HomeTimer> = emptyList())

suspend fun HomeStore.loadRoutines() {
    if (demo || frozen || client == null) return
    val mine = routinesTurn
    val got = attempt { get(Asks.routines) }.getOrNull()
    if (mine != routinesTurn) return // a tap since then knows better
    if (got != null) { if (routines != got) routines = got; routinesUnconfirmed = false }
    routinesMissing = got == null && routines == null
}
fun HomeStore.switchRoutine(r: AutoRoutine) =
    change("${r.name} was not changed", { it.copy(routines = it.routines.map { x -> if (x.id == r.id) x.copy(on = !r.on) else x }) }) { it.post("/api/routines/${r.id}", json("on" to !r.on)) }
fun HomeStore.pauseRoutines(paused: Boolean) = change("Nothing was changed", { it.copy(paused = paused) }) { it.post("/api/routines/pause", json("paused" to paused)) }
fun HomeStore.lightsOff(minutes: Int) =
    change("The timer was not set", { if (demo) it.copy(timers = it.timers + HomeTimer(UUID.randomUUID().toString(), "Lights off", clockText(Instant.now().plusSeconds(minutes * 60L)))) else it }) {
        it.post("/api/timers", json("kind" to "do", "text" to "lights off", "minutes" to minutes))
    }
/** A timer in plain words, like "lights off every night at 11". Returns why it was not set, or null when it was. */
suspend fun HomeStore.setTimer(words: String): String? {
    val c = client
    if (demo || c == null) { routines = routines?.let { it.copy(timers = it.timers + HomeTimer(UUID.randomUUID().toString(), words, "Demo")) }; return null }
    val mine = ++routinesTurn
    val e = attempt {
        val data = c.post("/api/timers", json("kind" to "say", "text" to words))
        val got = plainJson.read(RoutinesReply.serializer(), data)
        if (mine == routinesTurn && client?.server == c.server) { routines = got; routinesUnconfirmed = false; keep(data, Asks.routines) }
    }.exceptionOrNull()
    return when (e) {
        null -> null
        is HomeError.Said -> e.words.capital()
        HomeError.Unreachable -> { loadRoutines(); "HomeBot did not answer. Check the list before you try again." } // it may have arrived all the same
        else -> "The timer was not set."
    }
}
fun HomeStore.cancelTimer(t: HomeTimer) = change("The timer was not cancelled", { it.copy(timers = it.timers.filter { x -> x.id != t.id }) }) { it.delete("/api/timers/${t.id}") }

/** Shows the change at once, then what HomeBot answers. One that fails goes back. */
private fun HomeStore.change(failed: String, show: (RoutinesReply) -> RoutinesReply, send: suspend (HomeClient) -> ByteArray) {
    val before = routines ?: return
    if (frozen) return
    routines = show(before)
    val mine = ++routinesTurn; val c = client
    if (demo || c == null) return
    scope.launch {
        attempt {
            val data = send(c); val got = plainJson.read(RoutinesReply.serializer(), data)
            if (mine == routinesTurn && client?.server == c.server) { routines = got; routinesUnconfirmed = false; keep(data, Asks.routines) }
        }.onFailure { say(it.words()?.capital() ?: failed); if (mine == routinesTurn) routines = before; loadRoutines() }
    }
}
