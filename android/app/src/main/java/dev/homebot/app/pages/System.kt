package dev.homebot.app.pages

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import java.time.Instant

/** Everything behind the home: its devices, the server, the network, and what the days were like. */
@Composable
fun SystemPage() {
    val nav = LocalNav.current; val first = remember { nav.take("tab") ?: "devices" }; var tab by remember { mutableStateOf(first) }
    if (tab == "costs") { CostsPage { tab = "insights" }; return }
    key(tab) { Sheet("System") {
        Segments(listOf("devices" to "Devices", "server" to "Server", "network" to "Network", "insights" to "Insights"), tab, always = true) { tab = it }
        when (tab) {
            "server" -> Loading("server", serverSource, 20_000, 420.dp, "The server didn’t answer. Trying again.") { ServerTab(it) }
            "network" -> NetworkTab()
            "insights" -> InsightsTab { tab = "costs" }
            else -> DevicesTab()
        }
    } }
}

@Composable
private fun Box1(title: String, note: String = "", content: @Composable ColumnScope.() -> Unit) = Card(gap = 4.dp) { Row(Modifier.padding(bottom = 4.dp)) { T(title, 17, 700, modifier = Modifier.weight(1f)); T(note, 14, color = pal.muted) }; content() }
@Composable private fun Plain(text: String) = Box(Modifier.fillMaxWidth().heightIn(min = 60.dp), Alignment.Center) { T(text, 15, color = pal.muted, align = TextAlign.Center) }
@Composable private fun Badge(symbol: String, colour: Color) = Box(Modifier.size(40.dp).background(pal.track, RoundedCornerShape(13.dp)), Alignment.Center) { Sym(symbol, 21, colour) }
private val Palette.bad get() = hex(if (dark) 0xFF8F96 else 0xBE2837)

// Devices

@Composable
private fun DevicesTab() {
    val home = LocalHome.current; val p = pal; var asking by remember { mutableStateOf(false) }
    val has = home.layout
    Cards {
        Attention()
        Card { 
            // Only what this home has.
            for (l in has.lamps) StatusRow(l.symbol, "${l.name} lamp", home.state(l)?.let { if (!it.on) "Off" else if (l.dims) "${it.percent}%" else "On" } ?: "No answer")
            if (has.purifier != null) StatusRow("wind", "Air purifier", if (home.purifier?.isAvailable == true) (if (home.purifier?.on == true) "On" else "Off") else "No answer")
            if (has.has("printer")) StatusRow("cube.transparent", "3D printer", home.printerText)
            if ("door" in has.sensors) StatusRow("door.left.hand.closed", "Door", home.doorText)
            has.sensors["motion"]?.let { StatusRow("figure.walk.motion", home.entities[it]?.name ?: "Motion sensor", if (home.entities[it]?.isAvailable == true) "Working" else "No reading") }
            if ("temperature" in has.sensors) StatusRow("thermometer.medium", "Room sensor", home.roomSensorText)
            for (x in has.plugs) StatusRow("powerplug", "${x.name} plug", home.watts(x.entity)?.let { "${it.whole()} W" + if (x.locked) ", locked on" else "" } ?: home.entities[x.entity]?.takeIf { it.isAvailable }?.let { if (it.on) "On" else "Off" } ?: "No answer")
            if (has.has("monitor")) StatusRow("display", "Monitor", home.monitorText)
            if (has == HomeLayout.nothing) StatusRow("house", "No devices yet", "Set them up in HomeBot")
        }
        Card(gap = 12.dp) {
            if (asking) {
                T("Disconnect this phone?", 17, 700); T("The address and key are removed from this phone. You can enter them again.", 15, color = p.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Pill("Disconnect", Modifier.weight(1f), fill = SolidColor(hex(0xC93A45)), color = Color.White, always = true) { home.forget() }; Pill("Keep it", Modifier.weight(1f), always = true) { asking = false } }
            } else TextButton(if (home.demo) "Leave the sample home" else "Disconnect this phone") { if (home.demo) home.leaveDemo() else asking = true }
        }
    }
}

/** What HomeBot's own check found, worst first. A tap says what to do about it. */
@Composable
private fun Attention() {
    val home = LocalHome.current; val p = pal; var all by remember { mutableStateOf(false) }; var open by remember { mutableStateOf<String?>(null) }; val c = home.homeCheck
    LaunchedEffect(Unit) { home.loadCheck() }
    if (c == null || c.wanted == false) return
    if (c.state != "ok" || c.findings.isEmpty()) { val ok = c.state == "ok"; Card { Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { Badge(if (ok) "checkmark" else "questionmark", if (ok) p.ok else p.muted); T(if (ok) "Nothing needs attention" else c.message ?: "Could not check the home just now.", 15, 600) } }; return }
    val found = c.worstFirst
    Box1("Needs attention", if (found.size == 1) "1 thing" else "${found.size} things") {
        for (f in found.take(if (all) 99 else 4)) Row(Modifier.fillMaxWidth().tap(always = true) { open = if (open == f.id) null else f.id }.heightIn(min = 52.dp).padding(vertical = 5.dp), Arrangement.spacedBy(12.dp)) {
            Badge("exclamationmark.triangle", if (f.level > 1) p.bad else p.warn)
            Column(Modifier.weight(1f), Arrangement.spacedBy(1.dp)) {
                T(f.title, 15, 600); T(f.meaning, 14, color = p.muted, lines = if (open == f.id) 99 else 1)
                if (open == f.id && f.step.isNotEmpty()) T(f.step, 14, modifier = Modifier.padding(top = 5.dp).background(p.track, RoundedCornerShape(12.dp)).padding(12.dp, 8.dp))
            }
        }
        if (found.size > 4) TextButton(if (all) "Show fewer" else "Show ${found.size - 4} more") { all = !all }
    }
}

// Server

@Composable
private fun ServerTab(r: ServerReport) = Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    val p = pal; var off by remember { mutableStateOf(false) }; val on = r.containers.filter { it.state != Container.Health.Off }; val stopped = r.containers.filter { it.state == Container.Health.Off }; val sick = on.count { it.state == Container.Health.Bad }
    val late = r.backups.count { it.late }; val newest = r.backups.mapNotNull { it.at }.maxOrNull(); val words = ago(newest).split(" "); val tunnel = r.containers.firstOrNull { "cloudflared" in it.name + it.image }; val down = tunnel != null && tunnel.state != Container.Health.Ok
    Tiles(listOf(
        { Tile("Containers", "${on.size}", "running", if (sick > 0) "$sick in trouble" else if (stopped.isEmpty()) "All of them" else "${stopped.size} stopped", it, sick > 0) },
        { Tile("Tunnel", "${r.routes.size}", if (r.routes.size == 1) "address" else "addresses", if (r.routes.isEmpty()) "Not set up" else if (tunnel == null) "Reachable from outside" else if (down) "The tunnel is down" else "Connected", it, down) }))
    Tile("Last backup", if (newest == null) "None" else if (words.size == 3) "${words[0]} ${words[1]}" else "Now", if (words.size == 3) "ago" else "", if (r.backups.isEmpty()) "Not set up" else if (late == 0) "All on time" else "$late of ${r.backups.size} late", Modifier.fillMaxWidth(), late > 0)
    Cards {
        Box1("Containers") {
            if (r.containers.isEmpty()) Plain("No containers on this server.")
            for (c in on + if (off) stopped else emptyList()) Row(Modifier.fillMaxWidth().heightIn(min = 42.dp).semantics(true) {}, Arrangement.spacedBy(11.dp), Alignment.CenterVertically) {
                val bad = c.state == Container.Health.Bad; Box(Modifier.size(10.dp).background(if (c.state == Container.Health.Ok) p.ok else if (bad) p.bad else p.muted.copy(alpha = 0.4f), CircleShape))
                T(c.title, 15, 600, modifier = Modifier.weight(1f), lines = 1); T(c.words, 14, if (bad) 600 else 400, if (bad) p.bad else p.muted, digits = true)
            }
            if (stopped.isNotEmpty()) TextButton("${if (off) "Hide" else "Show"} ${stopped.size} stopped") { off = !off }
        }
        Box1("Backups") {
            if (r.backups.isEmpty()) Plain("No backups are set up.")
            for (b in r.backups) Row(Modifier.heightIn(min = 52.dp).semantics(true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Badge(if (b.late) "exclamationmark.triangle" else "checkmark", if (b.late) p.warn else p.ok); Column(Modifier.weight(1f)) { T(b.name, 15, 600, lines = 1); T(ago(b.at) + if (b.late) ", late" else "", 14, if (b.late) 600 else 400, if (b.late) p.warn else p.muted) }; T(b.size, 15, color = p.muted, digits = true) }
        }
        Box1("Tunnel") {
            if (r.routes.isEmpty()) Plain("No addresses are open to the internet.")
            for (t in r.routes) Column(Modifier.fillMaxWidth().padding(vertical = 5.dp).semantics(true) {}) { T(t.hostname, 15, 600, lines = 1); T(t.target, 14, color = p.muted, lines = 1) }
        }
    }
}

// Network

@Composable
private fun NetworkTab() {
    var range by remember { mutableStateOf("day") }
    Loading("network$range", networkSource(range), 30_000, 420.dp, "The network didn’t answer. Trying again.") { r ->
        if (r.clients.isEmpty() && r.nodes.isEmpty()) { Box1("Network") { Plain("No word from the router yet. This fills when HomeBot can read it.") }; return@Loading }
        val here = r.clients.filter { it.state == "home" }.sortedWith(compareBy({ -(it.down + it.up) }, { it.name })); val down = speed(here.sumOf { it.down }); val up = speed(here.sumOf { it.up }); val lost = r.nodes.filter { it.state != "home" }; val p = pal
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Tiles(listOfNotNull(
                { Tile("Download now", down.first, down.second, here.firstOrNull()?.takeIf { !it.quiet }?.let { "Most by ${it.name}" } ?: "All quiet", it) }, { Tile("Upload now", up.first, up.second, "All devices together", it) },
                { Tile("Connected", "${here.size}", if (here.size == 1) "device" else "devices", "${here.count { it.type == "wired" }} by cable", it) },
                if (r.nodes.isEmpty()) null else { { Tile("Routers", "${r.nodes.size - lost.size}", "of ${r.nodes.size}", lost.firstOrNull()?.let { "${it.name} is offline" } ?: r.nodes.joinToString(", ") { it.name }, it, lost.isNotEmpty()) } }))
            Traffic(r, range) { range = it }
            Box1("Devices") { for (c in here) Row(Modifier.heightIn(min = 56.dp).semantics(true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Badge(c.symbol, p.accent); Column(Modifier.weight(1f)) { T(c.name, 15, 600, lines = 1); T(if (c.ip.isEmpty()) c.link else "${c.link}, ${c.ip}", 14, color = p.muted, lines = 1) }
                if (c.quiet) T("Quiet", 14, color = p.muted) else Column(horizontalAlignment = Alignment.End) { T("${speedText(c.down)} down", 14, 600, digits = true); T("${speedText(c.up)} up", 14, color = p.muted, digits = true) }
            } }
        }
    }
}

@Composable
private fun Traffic(r: NetworkReport, range: String, set: (String) -> Unit) = Card(gap = 14.dp) {
    val p = pal; var share by remember(r) { mutableStateOf<Float?>(null) }; val n = when (range) { "day" -> 48; "week" -> 56; else -> 60 }; val hours = when (range) { "day" -> 24.0; "week" -> 168.0; else -> 720.0 }
    val down = remember(r) { r.line("download", hours, n) }; val up = remember(r) { r.line("upload", hours, n) }; val known = down.filterNotNull(); val high = maxOf(1.0, (down + up).filterNotNull().maxOrNull() ?: 1.0); val i = share?.let { minOf(n - 1, (it * n).toInt()) }
    val v = (if (i != null) down[i] else if (known.isEmpty()) null else known.average())?.let(::speed); val blue = hex(0x2C8CF0); val green = hex(0x1FB89A); val span = mapOf("day" to "24 hours", "week" to "7 days")[range] ?: "30 days"
    Segments(ranges, range, always = true) { set(it) }
    ChartHead(v?.first ?: "–", (v?.second ?: "") + if (i == null) " on average, last $span" else " down",
        if (i != null) Instant.now().minusSeconds((hours * 3600 * (1 - (i + 0.5) / n)).toLong()).let { (if (range == "day") "" else it.local().say("EEE d MMM") + ", ") + hourText(it) } + (up[i]?.let { ", ${speedText(it)} up" } ?: "") else if (known.isEmpty()) "Nothing was recorded in this time" else "Busiest at ${speedText(high)}")
    Canvas(Modifier.fillMaxWidth().height(180.dp).scrub { share = it }.semantics { contentDescription = "Internet traffic, busiest at ${speedText(high)}" }) {
        val top = high * 1.05
        drawPath(gapLine(down, 0.0, top, size.width, size.height, true), Brush.verticalGradient(listOf(blue.copy(alpha = 0.42f), blue.copy(alpha = 0.03f)))); drawPath(gapLine(down, 0.0, top, size.width, size.height), Brush.horizontalGradient(listOf(blue, hex(0x7A5CFF))), style = Stroke(2.5f.dp.toPx(), cap = StrokeCap.Round))
        drawPath(gapLine(up, 0.0, top, size.width, size.height), green, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round))
        if (i != null) { val x = size.width * (i + 0.5f) / n; drawLine(p.muted.copy(alpha = 0.6f), Offset(x, 0f), Offset(x, size.height), 1.dp.toPx()) }
    }
    Row(verticalAlignment = Alignment.CenterVertically) { T("$span ago", 13, color = p.muted, modifier = Modifier.weight(1f)); for ((t, c) in listOf("Down" to blue, "Up" to green)) { Box(Modifier.size(16.dp, 8.dp).background(c, CircleShape)); T(t, 13, color = p.muted, modifier = Modifier.padding(start = 6.dp, end = 12.dp)) }; T("Now", 13, color = p.muted, modifier = Modifier.weight(1f), align = TextAlign.End) }
}

// Insights

@Composable
private fun InsightsTab(openCosts: () -> Unit) {
    val home = LocalHome.current; val p = pal; var range by remember { mutableStateOf("week") }; var costs by remember { mutableStateOf<CostReport?>(null) }; val spent = costs ?: remember { home.known(costSource("month")) }
    LaunchedEffect(home.canLoad) { if (home.canLoad) costs = attempt { home.fetch(costSource("month")) }.getOrNull() }
    Row(Modifier.fillMaxWidth().tap("AI costs", always = true, act = openCosts).card(p.card), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Badge("chart.bar", p.accent); Column(Modifier.weight(1f).padding(start = 5.dp)) { T("AI costs", 16, 600); spent?.let { T("${dollars(it.total)} in 30 days, ${dollars(it.today)} today", 14, color = p.muted, digits = true) } }; Sym("chevron.right", 20, p.muted)
    }
    Segments(listOf("week" to "Last 7 days", "month" to "Last 30 days"), range, always = true) { range = it }
    val few = { v: Double -> if (v < 10) v.short() else v.digits(0) }; val times = { v: Double -> "${kotlin.math.ceil(v).toInt()} times" }
    Loading("insights$range", insightSource(range), 300_000, 420.dp) { r -> Cards {
        DayBars("Things that happened", r.perDay(r.done) { it.events ?: 0.0 }, down(0x7A5CFF, 0x2C8CF0), { "${it.toInt()} changes" }) { "${few(it)} changes a day" }
        Box1("What changed most") { val k = r.byKind; if (k.isEmpty()) Plain("Nothing changed in this time."); for ((name, n) in k.take(5)) Column(Modifier.padding(vertical = 6.dp).semantics(true) {}, Arrangement.spacedBy(6.dp)) { Row { T(name, 15, 600, modifier = Modifier.weight(1f)); T("%,d".format(n), 15, 600, digits = true) }; Meter(n.toFloat() / k[0].second, p.selection) } }
        LocalHome.current.layout.sensors["door"]?.let { door -> DayBars("Door", r.turns(door), down(0xFFB04A, 0xE2553F), { "Opened ${times(it)}" }) { "Opened ${few(it)} times a day" } }
        // A sensor that never saw anything is broken or has no battery; Devices says so.
        val m = LocalHome.current.layout.sensors["motion"]?.let(r::turns).orEmpty(); if (m.any { (it.value ?: 0.0) > 0 }) DayBars("Motion", m, down(0x4FD6BE, 0x1F9E96), { "Seen ${times(it)}" }) { "Seen ${few(it)} times a day" }
        if (LocalHome.current.layout.has("wifi")) DayBars("Downloads, average speed", r.perDay(r.network.filter { it.entity?.contains("download") == true }) { it.avg ?: 0.0 }, down(0x5BB4FF, 0x2B66D0), ::speedText) { "${speedText(it)} on average" }
    } }
}
@Composable
private fun DayBars(title: String, days: List<InsightReport.Day>, fill: Brush, words: (Double) -> String, sum: (Double) -> String) = Card(gap = 6.dp) {
    val p = pal; var share by remember(days) { mutableStateOf<Float?>(null) }; val known = days.mapNotNull { it.value }; val n = days.size; val i = share?.let { minOf(n - 1, (it * n).toInt()) }
    T(title, 17, 700)
    if (known.isEmpty()) { Plain("Nothing was recorded in this time."); return@Card }
    val line = i?.let { k -> "${days[k].date.say("EEEE d MMMM")}: ${days[k].value?.let(words) ?: "not recorded"}" } ?: sum(known.average())
    T(line, 15, color = p.muted, lines = 1, shrink = 0.8f)
    Columns(days.map { d -> Column1(d.value?.let { listOf(fill to it) } ?: emptyList()) }, i, 130.dp, "$title, $line") { share = it }
    Below(if (n <= 7) days.map { it.date.say("EEE") } else null, days.first().date.say("d MMM"), "Today")
}

// AI costs

@Composable
private fun CostsPage(back: () -> Unit) {
    var range by remember { mutableStateOf("month") }; BackHandler(onBack = back)
    Sheet(null) {
        Row(verticalAlignment = Alignment.CenterVertically) { RoundButton("chevron.left", "Back to Insights", icon = 26, always = true, act = back); T("AI costs", 32, 700, tight = -0.02f) }
        Loading("costs$range", costSource(range), room = 420.dp) { r -> val p = pal
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                CostChart(r, range) { range = it }
                Cards {
                    CostCard("What it was for") { if (r.features.isEmpty()) T("Nothing yet.", 16, color = p.muted); for (f in r.features.take(5)) CostRow(CostPart.name(f.id), dollars(f.usd), if (f.id.endsWith("_talk") && f.seconds >= 60) "${f.calls} talks, ${dollars(f.usd / f.seconds * 60)} a minute" else if (f.calls == 1) "1 time" else "${f.calls} times", f.usd / maxOf(r.total, 1e-4), hex(CostPart.colour(f.id))) }
                    val all = maxOf(r.kinds.values.sum(), 1e-4)
                    CostCard("What you pay for") { for ((id, name, detail) in listOf(Triple("in_text", "Reading", "Instructions, tools and the talk so far"), Triple("out_audio", "Speaking", "The assistant’s voice"), Triple("out_text", "Thinking and writing", "Words and tool calls"), Triple("in_audio", "Listening", "Your voice")).sortedByDescending { r.kinds[it.first] ?: 0.0 }) { val v = (r.kinds[id] ?: 0.0) / all; CostRow(name, "${(v * 100).whole()}%", detail, v, hex(0x5B6CF0)) } }
                    val most = maxOf(r.local.maxOfOrNull { it.tokens } ?: 1, 1).toDouble()
                    CostCard("Free, on your Mac") { if (r.local.isEmpty()) T("No local answers in this time.", 16, color = p.muted); for (m in r.local.take(4)) CostRow(m.id.substringAfterLast("/"), "$0", "${m.calls} answers, ${compact(m.tokens)} tokens", m.tokens / most, hex(0x1FA672)) }
                }
                T("Estimates from Google’s list prices, before any free allowance." + (r.since?.let { " Counting since ${instant(it).local().say("d MMM")}." } ?: "") + if (r.unpriced > 0) " ${r.unpriced} calls have no known price and are left out." else "", 14, color = p.muted, modifier = Modifier.padding(horizontal = 6.dp))
            }
        }
    }
}
private fun compact(n: Int) = if (n >= 1_000_000) "${(n / 1e6).short()}M" else if (n >= 1000) "${(n / 1e3).digits(0)}K" else "$n"
@Composable private fun CostCard(title: String, rows: @Composable ColumnScope.() -> Unit) = Card(gap = 15.dp) { T(title, 18, 700); rows() }
@Composable
private fun CostRow(name: String, value: String, detail: String, share: Double, colour: Color) = Column(Modifier.semantics(true) {}, Arrangement.spacedBy(6.dp)) { Row { T(name, 16, 600, modifier = Modifier.weight(1f), lines = 1); T(value, 16, 700, digits = true) }; Meter(share.toFloat(), SolidColor(colour)); T(detail, 14, color = pal.muted, lines = 1) }

@Composable
private fun CostChart(r: CostReport, range: String, set: (String) -> Unit) = Card(gap = 14.dp) {
    var share by remember(r) { mutableStateOf<Float?>(null) }; val n = maxOf(1, r.days.size); val i = share?.let { minOf(n - 1, (it * n).toInt()) }; val d = i?.let(r.days::getOrNull); val ids = CostPart.order.filter { id -> r.features.any { it.id == id && it.usd > 0 } }
    val day = { s: String, f: String -> runCatching { java.time.LocalDate.parse(s).say(f) }.getOrDefault("") }
    Segments(listOf("week" to "Last 7 days", "month" to "Last 30 days"), range, always = true) { set(it) }
    val b = r.previous; val c = if (b != null && b > 0.01) ((r.total - b) / b * 100).whole() else null
    ChartHead(dollars(d?.usd ?: r.total), d?.let { day(it.day, "EEEE d MMMM") } ?: if (range == "week") "in the last 7 days" else "in the last 30 days",
        if (d != null) CostPart.order.mapNotNull { id -> d.features[id]?.takeIf { it > 0 }?.let { "${CostPart.name(id)} ${dollars(it)}" } }.take(2).joinToString(", ").ifEmpty { "Nothing that day" } else "${dollars(r.today)} today" + (c?.let { ", " + if (kotlin.math.abs(it) < 3) "about the same as before" else "${kotlin.math.abs(it)}% ${if (it < 0) "less" else "more"} than before" } ?: ""))
    Columns(r.days.map { x -> Column1(ids.mapNotNull { id -> x.features[id]?.takeIf { it > 0 }?.let { SolidColor(hex(CostPart.colour(id))) to it } }, dollars(x.usd).takeIf { x.usd > 0 }) }, i, 210.dp, "AI costs by day, ${dollars(r.total)} in all") { share = it }
    Below(if (range == "week" && n == 7) r.days.map { day(it.day, "EEE") } else null, day(r.days.firstOrNull()?.day ?: "", "d MMM"), "Today")
    @OptIn(ExperimentalLayoutApi::class) FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { for (id in ids) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(10.dp).background(hex(CostPart.colour(id)), CircleShape)); T(CostPart.name(id), 13, color = pal.muted) } }
}
