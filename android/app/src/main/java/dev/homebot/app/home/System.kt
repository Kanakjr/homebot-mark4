package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.*
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** The words and sums of the System page. The same rules as the dashboard's lib/system.ts and the iPad's System.swift. */
@Immutable @Serializable
data class Container(val name: String, val image: String = "", val status: String, val health: String? = null, val uptime: String? = null) {
    enum class Health { Bad, Ok, Off }
    // Docker keeps the last health note of a container that was stopped long ago, so that alone means nothing.
    val state: Health get() = if (status == "restarting" || status == "dead" || (status == "running" && health == "unhealthy")) Health.Bad else if (status == "running") Health.Ok else Health.Off
    val words: String get() = when (state) {
        Health.Bad -> if (status == "running") "Not healthy" else if (status == "restarting") "Restarting" else "Crashed"
        Health.Off -> "Stopped"
        Health.Ok -> {
            val u = uptime?.substringBefore(" ").orEmpty(); val unit = mapOf("d" to "day", "h" to "hour", "m" to "minute")[u.takeLast(1)]; val n = u.dropLast(1).toIntOrNull()
            if (health == "starting") "Starting" else if (unit == null || n == null) "Running" else "Up $n $unit${if (n == 1) "" else "s"}"
        }
    }
    /** "homebot-cinema" as "Homebot cinema" */
    val title: String get() = name.replace("-", " ").replace("_", " ").capital()
    companion object { /** Those in trouble first, those switched off last. */ fun sorted(all: List<Container>) = all.sortedWith(compareBy({ it.state }, { it.name })) }
}
@Immutable @Serializable
data class TunnelRoute(val hostname: String, val service: String = "") {
    /** "transmission:9091" from "http://transmission:9091" */
    val target: String get() = service.substringAfter("://").trim('/').replace("host.docker.internal", "this Mac")
}
@Serializable
data class BackupReport(@SerialName("gdrive_mirror") val mirror: Mirror? = null, @SerialName("gdrive_snapshots") val weekly: Snapshots? = null) {
    @Serializable data class Mirror(@SerialName("last_sync") val lastSync: String? = null, val size: String? = null)
    @Serializable data class Snapshots(val snapshots: List<One>? = null) { @Serializable data class One(val size: String = "", val date: String = "") }
    @Immutable data class Copy(val id: String, val name: String, val at: Instant?, val size: String, val late: Boolean)
    /** Each kind of backup, and whether it is overdue: a daily one after a day and a half, a weekly one after eight days. */
    fun copies(now: Instant = Instant.now()): List<Copy> = buildList {
        fun late(d: Instant?, hours: Long) = d == null || Duration.between(d, now) > Duration.ofHours(hours)
        mirror?.let { m -> val d = date(m.lastSync); add(Copy("daily", "Daily copy on Drive", d, size(m.size), late(d, 36))) }
        weekly?.let { s -> val last = s.snapshots.orEmpty().map { date(it.date) to it.size }.maxByOrNull { it.first ?: Instant.MIN }; add(Copy("weekly", "Weekly snapshot on Drive", last?.first, size(last?.second), late(last?.first, 24 * 8))) }
    }
    companion object {
        /** The server's own local time, written without a zone. */
        fun date(s: String?): Instant? = s?.let { runCatching { LocalDateTime.parse(it.replace(" ", "T").take(19)).atZone(ZoneId.systemDefault()).toInstant() }.getOrNull() }
        fun size(s: String?): String = if (s.isNullOrEmpty() || s.last() !in "KMGT") s.orEmpty() else "${s.dropLast(1)} ${s.last()}B"
    }
}
fun ago(d: Instant?, now: Instant = Instant.now()): String {
    d ?: return "Never"
    val m = max(0, (Duration.between(d, now).seconds / 60.0).roundToInt()); val h = (m / 60.0).roundToInt()
    return if (m < 2) "Just now" else if (m < 60) "$m minutes ago" else if (h == 1) "1 hour ago" else if (h < 36) "$h hours ago" else "${(h / 24.0).roundToInt()} days ago"
}
@Immutable data class ServerReport(val containers: List<Container>, val routes: List<TunnelRoute>, val backups: List<BackupReport.Copy>)

@Immutable @Serializable
data class NetworkReport(@SerialName("mesh_nodes") val nodes: List<Node> = emptyList(), val clients: List<Client> = emptyList(), @SerialName("bandwidth_history") val history: List<Point> = emptyList(), val stale: Boolean? = null) {
    @Immutable @Serializable data class Node(@SerialName("friendly_name") val name: String = "", val state: String = "")
    @Immutable @Serializable
    data class Client(@SerialName("entity_id") val id: String, @SerialName("friendly_name") val name: String = "", val state: String = "", val ip: String = "", @SerialName("connection_type") val type: String = "", @SerialName("down_kbps") val down: Double = 0.0, @SerialName("up_kbps") val up: Double = 0.0) {
        val link: String get() = mapOf("band5" to "5 GHz", "band2_4" to "2.4 GHz", "band6" to "6 GHz", "wired" to "Cable")[type] ?: "Wi-Fi"
        val quiet get() = down + up < 1
        val symbol: String get() { val n = name.lowercase(); return kinds.firstOrNull { (w, _) -> w.any { it in n } }?.second ?: "wifi" }
        private companion object {
            val kinds = listOf(listOf("ipad", "tab") to "ipad", listOf("phone", "pixel", "galaxy", "oneplus") to "iphone", listOf("cam") to "video", listOf("echo", "alexa", "speaker", "sonos") to "hifispeaker", listOf("xbox", "playstation") to "gamecontroller",
                listOf("chromecast", "shield") to "tv", listOf("bulb", "lamp", "light") to "lightbulb", listOf("plug", "tapo") to "powerplug", listOf("printer", "bambu") to "cube.transparent", listOf("mac", "laptop", "server", "mini", "desktop") to "desktopcomputer")
        }
    }
    @Serializable data class Point(@SerialName("entity_id") val entity: String, val value: Double = 0.0, val ts: String)
    /** Down or up in equal steps up to now; a step nobody measured stays empty. */
    fun line(part: String, hours: Double, steps: Int, now: Instant = Instant.now()): List<Double?> {
        val size = hours * 3600 / steps; val sum = DoubleArray(steps); val n = IntArray(steps)
        for (p in history) if (part in p.entity) {
            val d = runCatching { LocalDateTime.parse(p.ts.take(19)).toInstant(ZoneOffset.UTC) }.getOrNull() ?: continue // sent as UTC without saying so
            val i = min(steps - 1, steps - 1 - floor((now.epochSecond - d.epochSecond) / size).toInt())
            if (i >= 0) { sum[i] += p.value; n[i]++ }
        }
        return List(steps) { if (n[it] > 0) sum[it] / n[it] else null }
    }
}
/** The router counts in kilobytes a second. */
fun speed(kb: Double): Pair<String, String> = if (kb < 1000) "${if (kb < 1) 0 else kb.roundToInt()}" to "kB/s" else (kb / 1000).digits(if (kb < 100_000) 1 else 0) to "MB/s"
fun speedText(kb: Double) = speed(kb).let { "${it.first} ${it.second}" }

@Immutable
data class InsightReport(val days: Int, val activity: List<Row>, val presence: List<Row>, val network: List<Row>) {
    @Immutable @Serializable data class Row(val day: String, val domain: String? = null, @SerialName("entity_id") val entity: String? = null, val events: Double? = null, val avg: Double? = null, val transitions: Double? = null)
    @Immutable data class Day(val date: LocalDate, val value: Double?)
    val done: List<Row> get() = activity.filter { it.domain in kinds }
    val byKind: List<Pair<String, Int>> get() = done.groupBy { it.domain }.map { (k, v) -> kinds.getValue(k!!) to v.sumOf { it.events ?: 0.0 }.toInt() }.filter { it.second > 0 }.sortedWith(compareBy({ -it.second }, { it.first }))
    /** One number for each of the last days, oldest first; a day without a record is null. */
    fun perDay(rows: List<Row>, value: (Row) -> Double): List<Day> {
        val sums = rows.groupBy { it.day.take(10) }.mapValues { (_, v) -> v.sumOf(value) }; val today = LocalDate.now()
        return List(days) { i -> today.minusDays((days - 1 - i).toLong()).let { Day(it, sums[it.toString()]) } }
    }
    /** A door that opens and closes changes twice. */
    fun turns(entity: String) = perDay(presence.filter { it.entity == entity }) { (it.transitions ?: 0.0) / 2 }
    companion object { /** What people did, not what sensors and cameras measured. */
        val kinds = mapOf("light" to "Lamps", "media_player" to "Music", "fan" to "Air purifier", "switch" to "Plugs", "binary_sensor" to "Door and motion", "climate" to "Heating") }
}

/** What HomeBot's own check of the server found. */
@Immutable @Serializable
data class HomeCheck(val state: String, val checked: String? = null, val message: String? = null, val wanted: Boolean? = null, val findings: List<Finding> = emptyList()) {
    @Immutable @Serializable data class Finding(val id: String, val level: Int = 1, val title: String, val meaning: String = "", val step: String = "")
    val worstFirst get() = findings.sortedByDescending { it.level }
}
suspend fun HomeStore.loadCheck() {
    if (demo) { homeCheck = Demo.check; return }
    attempt { get(Asks.check) }.getOrNull()?.let { if (homeCheck != it) homeCheck = it }
}
/** "Check" or "Good" for the menu, once that is known. */
val HomeStore.checkWord: String? get() = homeCheck?.let { if (it.state != "ok" || it.wanted == false) null else if (it.findings.isEmpty()) "Good" else "Check" }

@Serializable private data class C(val containers: List<Container> = emptyList())
@Serializable private data class R(val routes: List<TunnelRoute> = emptyList())
@Serializable private data class A(val data: List<InsightReport.Row>)

/** Any part that this server does not have is simply empty; only when nothing answers is it a failure. What runs right now is not worth showing from long ago. */
val serverSource = Source(listOf(Ask.of(C.serializer(), "/api/server/containers", seconds = 25), Ask.of(R.serializer(), "/api/server/tunnel", seconds = 25), Ask.of(BackupReport.serializer(), "/api/server/backups", seconds = 25)), 600.0, { Demo.server() }) { p ->
    ServerReport(Container.sorted((p[0] as? C)?.containers.orEmpty()), (p[1] as? R)?.routes.orEmpty(), (p[2] as? BackupReport)?.copies().orEmpty())
}
// "Download now" from minutes ago would be a lie.
fun networkSource(range: String) = Source.of(Ask.of(NetworkReport.serializer(), "/api/network", mapOf("hours" to (mapOf("day" to "24", "week" to "168")[range] ?: "720")), seconds = 25), 120.0) { Demo.network(range) }
fun insightSource(range: String): Source<InsightReport> {
    val days = if (range == "week") 7 else 30
    return Source(listOf("activity", "presence", "network").map { Ask.of(A.serializer(), "/api/analytics", mapOf("metric" to it, "hours" to "${days * 24}"), seconds = 25) }, sample = { Demo.insights(days) }) { p ->
        val (a, b, n) = p.map { it as? A ?: throw HomeError.Unreachable }
        InsightReport(days, a.data, b.data, n.data)
    }
}
