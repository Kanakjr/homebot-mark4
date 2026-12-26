package dev.homebot.app.pages

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*

val ranges = listOf("day" to "Day", "week" to "Week", "month" to "Month")

@Composable
fun AirPage() = Sheet("Air") { Cards { PurifierCard(); AirHistory() } }

@Composable
private fun PurifierCard() {
    val home = LocalHome.current; val p = pal; val a = home.purifier; val on = a?.on == true; val dust = a?.number("pm25"); val there = a?.isAvailable == true
    Card(fill = p.air, ink = p.airInk, gap = 16.dp) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { T("Air purifier", 17, 700); T(if (!there) "No answer" else if (on) "On" else "Off", 15, color = p.airMuted) }
            BigSwitch(on, "Air purifier", if (p.dark) hex(0x3F8CFF) else hex(0x0B3F86), Color.White.copy(alpha = 0.25f), enabled = there) { home.setAirOn(!on) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
            AirDial(136.dp)
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { AirFact("Fine dust", dust?.let { "${it.whole()}, ${dustWord(it).first}" } ?: "No reading", size = 24); AirFact("Filter", filterText(home), home.filterNeedsReplacing, 24) }
        }
        AirModes()
    }
}

@Composable
private fun AirHistory() {
    var metric by remember { mutableStateOf("dust") }; var range by remember { mutableStateOf("week") }
    Card(gap = 12.dp) {
        Segments(listOf("dust" to "Fine dust", "temperature" to "Temperature", "humidity" to "Humidity"), metric, always = true) { metric = it }
        Segments(ranges, range, always = true) { range = it }
        Loading(metric + range, airSource(metric, range), room = 420.dp) { AirChart(it) }
    }
}

@Composable
private fun AirChart(r: AirReport) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    val p = pal; val dust = r.metric == "dust"; val unit = mapOf("temperature" to "°", "humidity" to "%")[r.metric] ?: ""; val say = { v: Double -> v.digits(if (r.metric == "temperature") 1 else 0) + unit }
    var share by remember(r) { mutableStateOf<Float?>(null) }; val start = r.points.firstOrNull()?.at ?: 0.0; val span = maxOf(1.0, r.end - start)
    val top = r.highest?.value ?: 1.0; val least = r.lowest?.value ?: 0.0; val room = maxOf(if (r.metric == "temperature") 0.6 else 4.0, (top - least) * 0.15)
    val low = if (dust) 0.0 else least - room; val high = if (dust) maxOf(36.0, top * 1.15) else top + room
    val k = share?.let { s -> val at = start + s * span; r.points.lastOrNull { it.at <= at }?.takeIf { at - it.at < 6 * 3600 + 1 && at < nowMs() / 1000.0 + 60 } }
    Column {
        Row { T((if (k != null) k.value else r.average)?.let(say) ?: "–", 40, 700, digits = true, tight = -0.03f, modifier = Modifier.alignByBaseline())
            T("  " + (if (k != null) instant(k.at).let { if (r.range == "day") clockText(it) else it.local().say("EEE d MMM") + ", " + hourText(it) } else if (dust) "average, ${r.average?.let { dustWord(it).first } ?: "no readings"}" else "average"), 15, color = p.muted, lines = 1, modifier = Modifier.alignByBaseline()) }
        val h = r.highest; val l = r.lowest
        if (h != null && l != null) { val d = instant(h.at); T(if (dust) "Highest ${say(h.value)}, ${if (r.range == "day") "at ${hourText(d)}" else "on ${d.local().say(if (r.range == "week") "EEEE" else "d MMM")}"}" else "${say(l.value)} to ${say(h.value)}", 15, color = p.muted) }
    }
    // Where the labels go, and what they say.
    val ticks = remember(r) { when (r.range) {
        "day" -> (0..4).map { start + it * 6 * 3600.0 }.filter { it < r.end - 3600 }.map { it to hourText(instant(it)) }
        "week" -> (0..6).map { start + it * 86400.0 }.filter { it < r.end }.map { it to instant(it).local().say("EEE") }
        else -> (0..4).map { start + it * 7 * 86400.0 }.filter { it < r.end - 2 * 86400 }.map { it to instant(it).local().say("d MMM") }
    } }
    val m = rememberTextMeasurer(); val note = TextStyle(p.warn, 13.sp, FontWeight(600), fontFamily = sans); val label = TextStyle(p.muted, 13.sp, fontFamily = sans)
    Canvas(Modifier.fillMaxWidth().height(230.dp).scrub { share = it }.semantics { contentDescription = "Chart. Average ${r.average?.let(say) ?: "unknown"}, highest ${r.highest?.let { say(it.value) } ?: "unknown"}" }) {
        val h = size.height - 24.dp.toPx(); val x = { at: Double -> (size.width * (at - start) / span).toFloat() }; val y = { v: Double -> (h * (1 - (v - low) / (high - low))).toFloat() }; val w = x(r.points.lastOrNull()?.at ?: start); val v = r.points.map { it.value }
        ticks.forEachIndexed { i, t -> val at = x(t.first); if (i > 0) drawLine(p.muted.copy(alpha = 0.16f), Offset(at, 0f), Offset(at, h), 1.dp.toPx())
            val q = m.measure(t.second, label); drawText(q, topLeft = Offset(if (r.range == "week") at + (size.width / 7 - q.size.width) / 2 else at, h + 6.dp.toPx())) }
        if (dust) for ((n, words) in listOf(30.0 to "Fair above 30", 60.0 to "High above 60")) if (n < high) { drawLine(p.warn.copy(alpha = 0.5f), Offset(0f, y(n)), Offset(size.width, y(n)), 1.5f.dp.toPx()); val q = m.measure(words, note); drawText(q, topLeft = Offset(size.width - q.size.width, y(n) - q.size.height - 2.dp.toPx())) }
        if (dust) drawPath(gapLine(v, low, high, w, h, true), Brush.verticalGradient(listOf(hex(0x2C9BE0, 0.42f), hex(0x2C9BE0, 0.03f)), 0f, h)) // shading needs a true zero
        drawPath(gapLine(v, low, high, w, h), across(0x3F8CFF, 0x22B8B0), style = Stroke(2.5f.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        k?.value?.let { val c = Offset(x(k.at), y(it)); drawCircle(Color.White, 9.dp.toPx(), c); drawCircle(p.accent, 6.dp.toPx(), c) }
    }
    if (r.typical.isNotEmpty() && r.typical.all { it != null }) {
        val v = r.typical.filterNotNull(); val most = v.max(); val few = v.min(); val base = if (dust) 0.0 else few - (most - few) * 0.4 - 0.01
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.muted.copy(alpha = 0.18f)))
        Column { T(r.peakText ?: "A usual day", 17, 700); T(if (r.peakText == null) "${say(few)} to ${say(most)}, from the last two weeks" else "A usual day, from the last two weeks", 14, color = p.muted) }
        Canvas(Modifier.fillMaxWidth().height(82.dp)) { val slot = size.width / v.size; val w = slot * 0.74f
            v.forEachIndexed { i, x -> drawPath(bar(i * slot + (slot - w) / 2, w, maxOf(3.dp.toPx(), (size.height * (x - base) / maxOf(most - base, 0.001)).toFloat()), size.height, 3.dp.toPx(), 3.dp.toPx()), if (r.peakHour?.let { kotlin.math.abs(it - i) <= 1 } == true) p.barNow else p.bars) } }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { for (t in if (clock24) listOf("00", "12", "23") else listOf("12 am", "Noon", "11 pm")) T(t, 13, color = p.muted) }
    }
}
