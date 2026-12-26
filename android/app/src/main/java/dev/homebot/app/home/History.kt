package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

@Immutable @Serializable
data class EnergyReport(val range: String, val buckets: List<Bucket>, val units: Double, val previousUnits: Double? = null, val plugs: Map<String, Double> = emptyMap(), /** None of these when the home has set no price. */ val cost: Double? = null, val rate: Double? = null, val currency: String? = null) {
    @Immutable @Serializable data class Bucket(val start: Double, val units: Double? = null, val watts: Double? = null, val previous: Double? = null)
    /** Only said when both periods were recorded; small differences are not news. */
    val comparison: Pair<String, Boolean>? get() {
        val old = previousUnits?.takeIf { it > 0.05 } ?: return null
        val than = mapOf("day" to "than the 24 hours before", "week" to "than the week before", "month" to "than the 30 days before")[range] ?: ""
        val c = ((units - old) / old * 100).roundToInt()
        return if (abs(c) < 3) "About the same as before" to true else "${abs(c)}% ${if (c < 0) "less" else "more"} $than" to (c < 0)
    }
}

@Immutable @Serializable
data class AirReport(val metric: String, val range: String, val end: Double, val points: List<Point>, val average: Double? = null, val highest: Mark? = null, val lowest: Mark? = null, val typical: List<Double?> = emptyList(), val peakHour: Int? = null) {
    @Immutable @Serializable data class Point(val at: Double, val value: Double? = null)
    @Immutable @Serializable data class Mark(val value: Double, val at: Double)
    val peakText: String? get() {
        val h = peakHour ?: return null
        val part = if (h < 5) "at night" else if (h < 12) "in the morning" else if (h < 17) "in the afternoon" else if (h < 21) "in the evening" else "at night"
        val clock = if (h == 0) "midnight" else if (h == 12) "noon" else "${h % 12} $part"
        return mapOf("dust" to "Dustiest", "temperature" to "Warmest", "humidity" to "Most humid")[metric]?.let { "$it around $clock" }
    }
}

@Immutable @Serializable
data class DayReport(val date: String, val start: Double, val end: Double, val until: Double, val lamps: List<List<Double>>, val door: List<List<Double>>, val music: List<List<Double>>, val dust: List<Double?>, val totals: Totals, val usual: Usual) {
    @Immutable @Serializable data class Totals(val units: Double? = null, val dust: Double? = null, val door: Double? = null, val lampHours: Double? = null, val musicHours: Double? = null)
    @Immutable @Serializable data class Usual(val days: Int = 0, val units: Double? = null, val dust: Double? = null, val door: Double? = null, val lampHours: Double? = null)
    @Immutable data class Event(val at: Double, val text: String)
    /** The day in words, newest first. */
    val events: List<Event> get() = buildList {
        for (s in door) if (s[0] > start) add(Event(s[0], if (s[1] >= until && until < end) "Door opened, still open" else "Door opened, ${length(s[1] - s[0])}"))
        for (s in lamps) { if (s[0] > start) add(Event(s[0], "Lamps on")); if (s[1] < until) add(Event(s[1], "Lamps off")) }
        for (s in music) add(Event(s[0], "Music, ${length(s[1] - s[0])}"))
    }.sortedByDescending { it.at }
    companion object {
        fun length(seconds: Double): String {
            val s = seconds.roundToInt()
            if (s < 60) return "${max(1, s)} sec"
            val m = (seconds / 60).roundToInt()
            return if (m < 60) "$m min" else if (m % 60 == 0) "${m / 60} h" else "${m / 60} h ${m % 60} min"
        }
    }
}

@Immutable @Serializable
data class Need(val id: String, val title: String, val detail: String = "") {
    val symbol: String get() = mapOf("door" to "door.left.hand.open", "printer" to "cube.transparent", "filter" to "wind", "thermometer" to "thermometer.medium", "backup" to "externaldrive.badge.exclamationmark")[id] ?: "exclamationmark"
}
@Serializable data class NeedsReply(val items: List<Need>)

// A chart of the last 24 hours goes stale much faster than one of the last month.
private fun keep(range: String) = if (range == "day") 3600.0 else 86400.0
fun energySource(range: String) = Source.of(Ask.of(EnergyReport.serializer(), "/api/history/energy", mapOf("range" to range), seconds = 25, snake = true), keep(range)) { Demo.energy(range) }
fun airSource(metric: String, range: String) = Source.of(Ask.of(AirReport.serializer(), "/api/history/air", mapOf("metric" to metric, "range" to range), seconds = 25, snake = true), keep(range)) { Demo.air(metric, range) }
/** `ago` is 0 for today. */
fun daySource(ago: Int): Source<DayReport> {
    val date = LocalDate.now().minusDays(ago.toLong()).toString()
    // Today is asked without a date, but kept under one, or yesterday would come back as today.
    return Source.of(Ask.of(DayReport.serializer(), "/api/history/day", if (ago == 0) emptyMap() else mapOf("date" to date), if (ago == 0) date else "", 25, true)) { Demo.day(ago) }
}

suspend fun HomeStore.loadNeeds() {
    if (demo) { heardNeeds = Demo.needs; return }
    attempt { get(Asks.needs) }.getOrNull()?.let { if (heardNeeds != it.items) heardNeeds = it.items }
}
/** The filter is known from its live reading too, so it shows at once and goes as soon as the counter is reset. */
val HomeStore.needs: List<Need> get() {
    val heard = heardNeeds.orEmpty()
    return (if (filterNeedsReplacing) listOf(heard.firstOrNull { it.id == "filter" } ?: Demo.needs[0]) else emptyList()) + heard.filter { it.id != "filter" }
}
