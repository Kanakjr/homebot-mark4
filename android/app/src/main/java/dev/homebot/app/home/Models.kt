package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import kotlin.math.floor
import kotlin.math.roundToInt

@Immutable
data class Entity(val id: String, val state: String, val attributes: JsonObject = JsonObject(emptyMap()), val name: String? = null) {
    constructor(id: String, state: String, vararg a: Pair<String, Any?>) : this(id, state, json(*a))

    val isAvailable get() = state !in away && attributes["available"].bool != false
    val on get() = state == "on"
    fun number(key: String): Double? = attributes[key].number
    fun text(key: String): String = attributes[key].string ?: ""
    fun with(vararg a: Pair<String, Any?>) = copy(attributes = JsonObject(attributes + json(*a)))

    fun toJson() = json("entity_id" to id, "state" to state, "friendly_name" to name, "attributes" to attributes)
    companion object {
        private val away = setOf("unavailable", "unknown", "offline")
        fun of(j: JsonElement?): Entity? {
            val id = j["entity_id"].string ?: return null
            // Most states are text, but some sensors send a bare number.
            val raw = j["state"]
            val state = raw.string ?: raw.bool?.let { if (it) "on" else "off" } ?: (raw as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content ?: "unavailable"
            return Entity(id, state, j["attributes"] as? JsonObject ?: JsonObject(emptyMap()), j["friendly_name"].string)
        }
        fun all(reply: JsonElement): List<Entity> = (reply["domains"] as? JsonObject)?.values.orEmpty().flatMap { it["entities"].list.orEmpty() }.mapNotNull(::of)
    }
}

@Serializable data class EnergyReply(val history: List<Point>) {
    @Serializable data class Point(@SerialName("entity_id") val entity: String, val value: Double, val ts: String)
}

/** Average watts for one hour, both plugs added together. `null` when nothing was recorded. */
@Immutable data class PowerHour(val start: Instant, val watts: Double?)

object PowerHistory {
    fun hours(points: List<EnergyReply.Point>, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): List<PowerHour> {
        // Clock hours, so a bar labelled 9 PM holds 9 to 10 PM.
        val current = now.atZone(zone).truncatedTo(ChronoUnit.HOURS).toInstant()
        val sums = Array(24) { HashMap<String, DoubleArray>() }
        for (p in points) {
            val at = runCatching { LocalDateTime.parse(p.ts.take(19)).toInstant(ZoneOffset.UTC) }.getOrNull() ?: continue // UTC, without saying so
            val slot = floor((at.epochSecond - current.epochSecond) / 3600.0).toInt() + 23
            if (slot !in 0..23) continue
            sums[slot].getOrPut(p.entity) { DoubleArray(2) }.let { it[0] += p.value; it[1] += 1.0 }
        }
        return List(24) { i -> PowerHour(current.plusSeconds((i - 23) * 3600L), sums[i].takeIf { it.isNotEmpty() }?.values?.sumOf { it[0] / it[1] }) }
    }
}

/** What one hand asked for and another refused, in words fit for the screen. */
sealed class HomeError(m: String) : Exception(m) {
    object BadKey : HomeError("key") { private fun readResolve(): Any = BadKey }
    object Unreachable : HomeError("unreachable") { private fun readResolve(): Any = Unreachable }
    class Server(val code: Int) : HomeError("server $code")
    class Said(val words: String) : HomeError(words)
}

fun instant(seconds: Double): Instant = Instant.ofEpochMilli((seconds * 1000).toLong())
/** "2026-12-25T10:00:00.123+05:30", with or without the fraction. */
fun stamp(s: String?): Instant? = s?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
fun Instant.local(): LocalDateTime = LocalDateTime.ofInstant(this, ZoneId.systemDefault())
fun Instant.day(): LocalDate = local().toLocalDate()
fun Double.whole(): Int = roundToInt()
fun String.capital() = replaceFirstChar { it.uppercase() }

/** Whether this phone shows the time as 21:40 or 9:40. Set when the app opens. */
var clock24 = true
private fun pattern(p: String) = java.time.format.DateTimeFormatter.ofPattern(p, java.util.Locale.getDefault())
fun java.time.temporal.TemporalAccessor.say(p: String): String = pattern(p).format(this)
fun clockText(t: Instant): String = t.local().say(if (clock24) "HH:mm" else "h:mm")
fun clockText(t: LocalDateTime): String = t.say(if (clock24) "HH:mm" else "h:mm")
/** "Today", "Yesterday" or "14 December" */
fun dayName(t: Instant, short: Boolean = false): String = when (t.day()) {
    LocalDate.now() -> "Today"
    LocalDate.now().minusDays(1) -> "Yesterday"
    else -> t.local().say(if (short) "d MMM" else "d MMMM")
}
fun Double.digits(n: Int): String = String.format(java.util.Locale.US, "%.${n}f", this)
/** "9.5", but "9" for 9.0 */
fun Double.short(): String = if (kotlin.math.abs(this - Math.round(this)) < 0.05) "${Math.round(this)}" else digits(1)
