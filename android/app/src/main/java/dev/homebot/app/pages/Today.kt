package dev.homebot.app.pages

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import java.time.LocalDate

@Composable
fun TodayPage() {
    val home = LocalHome.current; val nav = LocalNav.current; val p = pal
    var ago by remember { mutableIntStateOf(nav.take("ago")?.toIntOrNull() ?: 0) }; var today by remember { mutableStateOf(LocalDate.now()) }
    Every(30_000) { val d = LocalDate.now(); if (d != today) { today = d; ago = 0 } } // the page turns over at midnight
    LaunchedEffect(Unit) { home.loadNeeds() }
    val day = today.minusDays(ago.toLong())
    Sheet(if (ago == 0) "Today" else if (ago == 1) "Yesterday" else day.say("EEEE"), beside = {
        Row(Modifier.background(p.card, CircleShape), verticalAlignment = Alignment.CenterVertically) {
            RoundButton("chevron.left", "Day before", icon = 20, enabled = ago < 60, always = true) { ago++ }
            T(day.say("d MMM"), 15, 600); RoundButton("chevron.right", "Day after", icon = 20, enabled = ago > 0, always = true) { ago-- }
        }
    }) {
        Loading("day$ago $today", daySource(ago), room = 420.dp) { r -> Cards { DayLanes(r, Modifier.span()); NeedsCard(); if (home.layout.hasTotals) UsualCard(r, ago == 0); LatestCard(r) } }
    }
}

/** The day from left to right: a name and a total, then when it happened. */
@Composable
private fun DayLanes(day: DayReport, modifier: Modifier) = Card(modifier, gap = 16.dp) {
    val p = pal; val t = day.totals; val has = LocalHome.current.layout
    if (!has.hasDay) { T("Nothing to draw yet. This fills when HomeBot has a lamp, a door sensor or music.", 15, color = p.muted); return@Card }
    fun DrawScope.x(at: Double) = (size.width * (at - day.start) / (day.end - day.start)).toFloat()
    fun DrawScope.guides() { for (i in 1..3) drawLine(p.muted.copy(alpha = 0.22f), Offset(size.width * i / 4, 0f), Offset(size.width * i / 4, size.height), 1.dp.toPx()) }
    @Composable fun Lane(name: String, value: String?, symbol: String, content: @Composable () -> Unit) = Column(Modifier.semantics(true) {}, Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) { Sym(symbol, 20, p.muted); T(name, 15, 600, modifier = Modifier.weight(1f)); T(value ?: "No reading", 15, 700, digits = true) }; content()
    }
    @Composable fun Spans(name: String, value: String?, symbol: String, spans: List<List<Double>>, fill: Brush) = Lane(name, value, symbol) {
        Canvas(Modifier.fillMaxWidth().height(28.dp)) {
            val r = CornerRadius(8.dp.toPx())
            // The part of the day that has happened; the rest is only hinted at.
            drawRoundRect(p.track.copy(alpha = p.track.alpha * 0.5f), cornerRadius = r); drawRoundRect(p.track, size = Size(x(day.until), size.height), cornerRadius = r); guides()
            for (s in spans) { val a = x(s[0]); val w = maxOf(6.dp.toPx(), x(s[1]) - a); drawRoundRect(fill, Offset(minOf(a, size.width - w), 0f), Size(w, size.height), CornerRadius(minOf(6.dp.toPx(), w / 2))) }
        }
    }
    if (has.lamps.isNotEmpty()) Spans("Lamps", t.lampHours?.let { if (it < 0.02) "Off" else DayReport.length(it * 3600) }, "lamp.table", day.lamps, amber)
    if ("door" in has.sensors) Spans("Door", t.door?.let { if (it == 0.0) "Not opened" else if (it == 1.0) "Once" else "${it.toInt()} times" }, "door.left.hand.open", day.door, violet)
    if (has.has("music")) Spans("Music", t.musicHours?.let { if (it <= 0) "None" else DayReport.length(it * 3600) }, "music.note", day.music, pink)
    if (has.purifier != null) Lane("Fine dust", t.dust?.let { "${dustWord(it).first.capital()}, ${it.whole()}" }, "aqi.low") {
        Canvas(Modifier.fillMaxWidth().height(84.dp)) {
            guides(); val top = maxOf(10.0, (day.dust.filterNotNull().maxOrNull() ?: 0.0) * 1.15); val w = x(day.until)
            drawPath(gapLine(day.dust, 0.0, top, w, size.height, true), printGreen, 0.28f); drawPath(gapLine(day.dust, 0.0, top, w, size.height), printGreen, style = Stroke(3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { for (h in if (clock24) listOf("00", "06", "12", "18", "24") else listOf("12 am", "6 am", "Noon", "6 pm", "12 am")) T(h, 13, color = p.muted) }
}

@Composable
private fun NeedsCard() {
    val home = LocalHome.current; val p = pal; val n = home.needs
    Card(fill = if (p.dark || n.isEmpty()) p.card else diagonal(0xFFF3DF, 0xFFE2BE), gap = 12.dp) {
        T(if (n.isEmpty()) "Nothing needs you" else "Needs you", 17, 700)
        if (n.isEmpty()) T("Everything HomeBot watches is fine.", 15, color = p.muted)
        for (i in n) Row(Modifier.semantics(true) {}, Arrangement.spacedBy(13.dp)) {
            Box(Modifier.size(42.dp).background(amber, RoundedCornerShape(13.dp)), Alignment.Center) { Sym(i.symbol, 23, Color.White) }
            Column(Modifier.weight(1f).heightIn(min = 42.dp), Arrangement.Center) { T(i.title, 16, 600); if (i.detail.isNotEmpty()) T(i.detail, 14, color = if (p.dark) p.muted else hex(0x6A4A2C)) }
        }
    }
}

@Composable
private fun UsualCard(day: DayReport, today: Boolean) = Card(gap = 4.dp) {
    val p = pal; val t = day.totals; val u = day.usual; val has = LocalHome.current.layout
    Row(Modifier.padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) { T(if (today) "So far today" else "Against a usual day", 17, 700, modifier = Modifier.weight(1f)); T(if (today) "Usual by now" else "Usual", 14, color = p.muted) }
    @Composable fun Line(n: String, v: String?, usual: String?) = Row(Modifier.heightIn(min = 40.dp).semantics(true) {}, verticalAlignment = Alignment.CenterVertically) { T(n, 16, color = p.muted, modifier = Modifier.weight(1f)); T(v ?: "–", 16, 700, digits = true); T(usual ?: "–", 16, color = p.muted, modifier = Modifier.width(56.dp), align = TextAlign.End, digits = true) }
    if (has.plugs.isNotEmpty()) Line("Electricity", t.units?.let { "${it.digits(1)} units" }, u.units?.digits(1)); if (has.purifier != null) Line("Fine dust", t.dust?.digits(0), u.dust?.digits(0)); if ("door" in has.sensors) Line("Door opened", t.door?.digits(0), u.door?.digits(0)); if (has.lamps.isNotEmpty()) Line("Lamps on", t.lampHours?.let { "${it.digits(1)} h" }, u.lampHours?.digits(1))
}

@Composable
private fun LatestCard(day: DayReport) = Card(gap = 2.dp) {
    val p = pal; var all by remember { mutableStateOf(false) }; val e = day.events
    T("Latest", 17, 700, modifier = Modifier.padding(bottom = 4.dp))
    if (e.isEmpty()) T("Nothing yet.", 15, color = p.muted)
    for (i in e.take(if (all) 200 else 7)) Row(Modifier.heightIn(min = 36.dp).semantics(true) {}, verticalAlignment = Alignment.CenterVertically) { T(clockText(instant(i.at)), 15, color = p.muted, modifier = Modifier.width(64.dp), digits = true); T(i.text, 15, 600, modifier = Modifier.weight(1f), digits = true) }
    if (e.size > 7) TextButton(if (all) "Show fewer" else "Show ${e.size - 7} more") { all = !all }
}
@Composable
fun TextButton(text: String, modifier: Modifier = Modifier, act: () -> Unit) = Box(modifier.tap(text, always = true, act = act).heightIn(min = 44.dp), Alignment.CenterStart) { T(text, 15, 700, pal.accent) }
