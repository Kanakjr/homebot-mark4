package dev.homebot.app.home

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.asImageBitmap
import dev.homebot.app.R
import java.time.*
import java.time.temporal.ChronoUnit
import java.util.UUID
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** A made-up home for looking around and for tests. Nothing here reaches a real device. */
object Demo {
    var context: Context? = null
    val book: KitchenBook? by lazy { context?.assets?.open("kitchen.json")?.use { plainJson.read(KitchenBook.serializer(), it.readBytes()) } }

    val entities = listOf(
        Entity("light.bedside", "on", "model" to "L530", "brightness" to 34, "color_temp" to 2500),
        Entity("light.table_lamp", "on", "model" to "WiZ RGBW Tunable", "brightness" to 222, "color_temp_kelvin" to 2700),
        Entity("switch.corner_lamp", "on", "model" to "WiZ Smart Socket"),
        Entity("fan.air_purifier", "on", "mode" to "auto", "temperature" to 26, "humidity" to 55, "pm25" to 2, "filter_life_remaining" to 0),
        Entity("switch.desk", "on", "power" to 96), Entity("switch.workstation", "on", "power" to 4),
        Entity("switch.monitor", "on", "brightness" to 70, "volume" to 40, "muted" to false, "input" to "USB-C", "mac_input" to "USB-C"),
        Entity("binary_sensor.room_door", "off", "available" to true), Entity("binary_sensor.bathroom_sensor", "unavailable"), Entity("sensor.room_temperature", "unavailable"),
        Entity("sensor.printer_status", "off", "gcode_state" to "offline"), Entity("sensor.deco_connected_clients", "18.0"), Entity(SPOTIFY, "idle"))
    val speakers = listOf(Speaker("1", "Echo Dot", "Speaker", true, false), Speaker("2", "Second Echo Dot", "Speaker", false, false), Speaker("3", "Headphones", "Smartphone", false, false))
    private fun tray(id: Int, colour: String, left: Int, active: Boolean = false) = json("id" to id, "type" to "PLA", "color" to colour, "remain" to left, "active" to active, "empty" to false)
    /** A song playing and a print running. */
    val busy = listOf(
        Entity(SPOTIFY, "playing", "media_title" to "Sample song", "media_artist" to "Sample artist", "media_duration" to 215, "media_position" to 86, "volume_level" to 0.4, "device_name" to "Echo Dot", "shuffle" to false, "repeat" to "off"),
        Entity("switch.printer_chamber_light", "on"), Entity("camera.printer", "idle", "has_frame" to false),
        Entity("sensor.printer_status", "on", "gcode_state" to "running", "subtask_name" to "Sample planter", "progress" to 42, "current_layer" to 118, "total_layers" to 280, "remaining_minutes" to 72, "nozzle_temp" to 220, "nozzle_target" to 220,
            "bed_temp" to 60, "bed_target" to 60, "chamber_temp" to 34, "speed_level" to 2, "ams_trays" to listOf(tray(0, "#2FBBA8", 64, true), tray(1, "#F4F1E8", 80), tray(2, "#2A2D3A", 35), json("id" to 3, "empty" to true))))
    val films = (1..10).map { Film("sample$it", if (it % 4 == 0) "series" else "movie", "Sample film $it", 2016 + it, 7.1, 112, listOf("Drama")) }
    val cinema = CinemaStore.Shelf(listOf(Going("sample11", "movie", "Sample film", true, progress = 0.35, minutesLeft = 66)), listOf(Coming("sample4", "Sample series", 2, 5, "Sample episode", out = true)))
    fun screens(playing: Boolean) = listOf(CinemaScreen("sample", "Mac mini", true, if (!playing) null else CinemaScreen.Playing("sample4", "series", "Sample series", 2, 4, 138.0, 3100.0, volume = 40.0, segments = listOf(CinemaScreen.Mark("intro", 92.0, 192.0), CinemaScreen.Mark("credits", 2915.0, 3100.0)))))
    fun filmCard(f: Film) = FilmCard("This is where the story is told in a few lines.", onServer = true, episodes = if (f.isSeries) (1..6).map { FilmCard.Part(2, it, "Sample episode", null, it < 6, it < 5) } else emptyList())
    val shelves = run {
        fun songs(n: String, r: IntRange) = r.map { Song("sample:$n$it", "Sample song $it", "Sample artist", "Sample album", null, 200) }
        Shelves(listOf(Crate("repeat", "On repeat", "Last 4 weeks", songs("a", 1..8)), Crate("film", "Film songs", "The ones you play most", songs("b", 9..15)), Crate("always", "Always yours", "The whole year", songs("c", 16..23))),
            listOf(Tape("sample:album", "Sample album", "Sample artist", 9)), listOf("Morning", "Workshop", "Slow evening", "Road trip").map { Tape("sample:$it", it, "You", 24) },
            Shelves.Hours(listOf(4, 2, 0, 0, 0, 2, 14, 30, 52, 88, 110, 60, 40, 32, 28, 24, 30, 44, 38, 30, 34, 26, 12, 6).map { it.toDouble() }, 1.79e9))
    }
    fun power(): List<PowerHour> = listOf(96, 72, 58, 42, 38, 36, 35, 34, 36, 42, 58, 74, 96, 118, 124, 112, 86, 92, 104, 131, 140, 122, 108, 100).let { w -> val h = Instant.now().truncatedTo(ChronoUnit.HOURS); w.mapIndexed { i, x -> PowerHour(h.plusSeconds((i - 23) * 3600L), x.toDouble()) } }

    private fun ago(days: Double) = nowMs() / 1000.0 - days * 86400
    fun prints() = listOf(PastPrint("planter", "Sample planter", 1, ago(0.036), 124, 68.0, true), PastPrint("pawn", "Sample chess pawn", 2, ago(3.0), 48, 9.5, true),
        PastPrint("vase", "Sample vase with a rather long name", 1, ago(9.0), 300, 112.0, true), PastPrint("none", "Sample hook", 1, ago(12.0)))
    fun printArt(): Map<String, Picture> = context?.let { c -> listOf("planter" to R.drawable.sample_planter, "pawn" to R.drawable.sample_pawn, "vase" to R.drawable.sample_vase).associate { (n, id) -> n to BitmapFactory.decodeResource(c.resources, id).asImageBitmap() } } ?: emptyMap()
    fun routines(): RoutinesReply {
        fun today(h: Int) = LocalDate.now().atTime(h, 30).atZone(ZoneId.systemDefault()).toOffsetDateTime().toString()
        return RoutinesReply(false, listOf(
            AutoRoutine("forgotten_lamps", "Forgotten lamps", "lightbulb.slash", "5:30 every morning", "Turns off lamps that are still on", true, today(5), "Turned off: Bedside"),
            AutoRoutine("clean_air", "Clean air", "wind", "Fine dust at 50 or more for 5 minutes", "Purifier to Favorite, then back to Auto when the air is clean", true),
            AutoRoutine("purifier_reset", "Purifier reset", "arrow.counterclockwise", "10:00 every morning", "Puts a purifier left on Silent back to Auto", false, today(10), "Purifier back to Auto")),
            listOf(HomeTimer("a", "Lights off", "23:10"), HomeTimer("b", "Reminder: take the laundry out", "18:00 tomorrow")))
    }

    val needs = listOf(Need("filter", "Replace the purifier filter", "It’s used up. Reset the counter after."), Need("thermometer", "Check the room thermometer", "It has shown 27° for a week or more."))
    private fun wave(i: Int, n: Double) = 0.5 + 0.35 * sin(i * 0.7) + 0.15 * sin(i * 2.3 + n)
    private fun midnight(d: LocalDate = LocalDate.now()) = d.atStartOfDay(ZoneId.systemDefault()).toEpochSecond().toDouble()
    private fun hour() = Instant.now().truncatedTo(ChronoUnit.HOURS).epochSecond.toDouble()

    fun energy(range: String): EnergyReport {
        val n = mapOf("day" to 24, "week" to 7)[range] ?: 30; val step = if (range == "day") 3600.0 else 86400.0; val base = if (range == "day") hour() else midnight(); val hours = step / 3600
        val b = List(n) { i -> val w = 30 + 60 * wave(i, 1.0); EnergyReport.Bucket(base - (n - 1 - i) * step, w * hours / 1000, w, (40 + 60 * wave(i, 3.0)) * hours / 1000) }
        val sum = b.sumOf { it.units!! }
        return EnergyReport(range, b, sum, b.sumOf { it.previous!! }, mapOf("switch.desk" to sum * 0.91, "switch.workstation" to sum * 0.09), sum * 0.3, 0.3, "EUR")
    }
    fun air(metric: String, range: String): AirReport {
        val (low, span) = mapOf("dust" to (3.0 to 32.0), "temperature" to (24.6 to 2.2), "humidity" to (44.0 to 18.0))[metric] ?: (0.0 to 1.0)
        val step = if (range == "day") 1800.0 else if (range == "week") 3600.0 else 21600.0
        val end = if (range == "day") hour() + 3600 else midnight() + 86400; val start = end - (if (range == "day") 1 else if (range == "week") 7 else 30) * 86400
        val shape = List(24) { h -> exp(-(h - 11.0).pow(2) / 14) }
        val pts = generateSequence(start) { it + step }.takeWhile { it < min(end, nowMs() / 1000.0) }.mapIndexed { i, at -> AirReport.Point(at, low + span * (0.62 * shape[instant(at).local().hour] + 0.3 * wave(i / 3, 2.0))) }.toList()
        val top = pts.maxBy { it.value!! }; val bottom = pts.minBy { it.value!! }
        return AirReport(metric, range, end, pts, pts.sumOf { it.value!! } / pts.size, AirReport.Mark(top.value!!, top.at), AirReport.Mark(bottom.value!!, bottom.at), shape.map { low + span * (0.15 + 0.6 * it) }, 11)
    }
    fun day(ago: Int): DayReport {
        val start = midnight(LocalDate.now().minusDays(ago.toLong())); val end = start + 86400; val until = if (ago == 0) start + 21.4 * 3600 else end
        fun span(a: Double, b: Double) = listOf(start + a * 3600, min(until, start + b * 3600))
        return DayReport("", start, end, until, listOf(span(6.8, 8.1), span(18.5, 24.0)), listOf(span(8.2, 8.21), span(12.4, 12.8), span(18.3, 18.35), span(20.1, 20.12)), listOf(span(19.0, 20.6)),
            List(((until - start) / 1800).toInt()) { 3 + 22 * exp(-(it / 2.0 - 11).pow(2) / 14) + 3 * wave(it, 1.0) }, DayReport.Totals(1.2, 9.0, 4.0, 4.2, 1.6), DayReport.Usual(14, 1.0, 12.0, 6.0, 5.1))
    }

    val check = HomeCheck("ok", "just now", null, true, listOf(HomeCheck.Finding("backup", 2, "Weekly snapshot failed", "Last good copy: 9 days ago.", "Start it again from the server."),
        HomeCheck.Finding("sensor", 1, "The room thermometer is silent", "It has not reported for two days.", "Change its battery.")))
    fun server(): ServerReport {
        fun up(n: String, u: String) = Container(n, n, "running", null, u)
        return ServerReport(Container.sorted(listOf(up("homebot-db", "12d 4h"), up("homebot-dashboard", "3h 10m"), up("home-photos", "12d 4h"), up("file-share", "12d 4h"), up("tunnel", "12d 4h"), up("home-cinema", "1d 2h"), Container("notes", "notes", "running", "unhealthy", "2d 1h"), Container("old-test", "old", "exited"))),
            listOf("home" to "this-mac:3001", "cinema" to "home-cinema:3000", "photos" to "home-photos:8080", "files" to "file-share:80").map { TunnelRoute("${it.first}.example.com", "http://${it.second}") },
            listOf(BackupReport.Copy("daily", "Daily copy on Drive", Instant.now().minusSeconds(9 * 3600), "12.4 GB", false), BackupReport.Copy("weekly", "Weekly snapshot on Drive", Instant.now().minusSeconds(9 * 86400), "9.8 GB", true)))
    }
    fun network(range: String): NetworkReport {
        val hours = if (range == "day") 24.0 else if (range == "week") 168.0 else 720.0; val n = 120
        fun c(name: String, i: Int, kind: String, down: Double = 0.0, up: Double = 0.0) = NetworkReport.Client(name, name, "home", "192.0.2.$i", kind, down, up)
        val points = (0 until n).flatMap { i -> val at = Instant.now().minusSeconds((hours * 3600 * (n - i) / n).toLong()).toString(); listOf(NetworkReport.Point("download", 1800 + 1500 * sin(i / 9.0) + 900 * sin(i / 3.1), at), NetworkReport.Point("upload", 500 + 320 * sin(i / 7.0 + 1), at)) }
        return NetworkReport(listOf(NetworkReport.Node("Living room", "home"), NetworkReport.Node("Bedroom", "home")), listOf(c("Mac mini", 10, "wired", 4200.0, 310.0), c("iPad", 11, "band5", 860.0, 40.0), c("Phone", 12, "band5", 120.0, 12.0),
            c("Echo Dot", 13, "band2_4"), c("Bedside lamp", 14, "band2_4"), c("Room camera", 15, "band2_4", 4.0, 240.0), c("3D printer", 16, "band2_4"), c("Desk plug", 17, "band2_4")), points, false)
    }
    fun insights(days: Int): InsightReport {
        fun rows(make: (Double, String) -> List<InsightReport.Row>) = (0 until days).flatMap { i -> make(((i * 7) % 5).toDouble(), LocalDate.now().minusDays((days - 1L - i)).toString()) }
        fun act(d: String, k: String, n: Double) = InsightReport.Row(d, k, events = n)
        return InsightReport(days, rows { k, d -> listOf(act(d, "light", 18 + 6 * k), act(d, "media_player", 12 + 3 * k), act(d, "fan", 30 - 4 * k), act(d, "switch", 6 + k)) },
            rows { k, d -> listOf(InsightReport.Row(d, entity = "binary_sensor.room_door", transitions = 8 + 4 * k)) }, rows { k, d -> listOf(InsightReport.Row(d, entity = "download", avg = 1400 + 700 * k)) })
    }
    fun costs(range: String): CostReport {
        val n = if (range == "week") 7 else 30
        val days = List(n) { i ->
            val k = ((n - 1 - i) * 7 % 11).toDouble(); val busy = if ((n - 1 - i) % 6 == 5) 0.0 else 1.0
            val x = mapOf("ipad_talk" to busy * (0.04 + 0.021 * k), "desk_talk" to 0.02 + 0.008 * ((i * 5) % 7), "chat" to 0.006 + 0.002 * (i % 4), "voice_note" to if (i % 3 == 0) 0.018 else 0.0)
            CostReport.Day(LocalDate.now().minusDays((n - 1L - i)).toString(), x.values.sum(), x)
        }
        val total = days.sumOf { it.usd }
        fun part(id: String, calls: Int, s: Double) = CostReport.Part(id, days.sumOf { it.features[id] ?: 0.0 }, calls * n / 30, s * n / 30)
        return CostReport(total, days.last().usd, total * 1.18, null, 0, days, listOf(part("ipad_talk", 74, 4980.0), part("desk_talk", 61, 2900.0), part("chat", 410, 0.0), part("voice_note", 38, 0.0)).sortedByDescending { it.usd },
            local = listOf(CostReport.Part("gemma-4-e4b", 0.0, 212 * n / 30, 0.0, 640_000 * n / 30)), kinds = mapOf("in_text" to total * 0.74, "out_audio" to total * 0.13, "out_text" to total * 0.08, "in_audio" to total * 0.05))
    }
}
