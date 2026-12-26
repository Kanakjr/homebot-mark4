package dev.homebot.app.pages

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*

@Composable
fun PowerPage() {
    val home = LocalHome.current; val nav = LocalNav.current; var range by remember { mutableStateOf(nav.take("range") ?: "week") }
    Sheet("Power") {
        Loading("energy$range", energySource(range), room = 420.dp) { r ->
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                @Composable fun Plug(x: HomeLayout.Plug, m: Modifier) = Tile(x.name, (r.plugs[x.entity] ?: 0.0).digits(1), "units", home.watts(x.entity)?.let { "${it.whole()} W now" } ?: "No answer now", m, share = ((r.plugs[x.entity] ?: 0.0) / maxOf(r.units, 0.001)).toFloat(), locked = x.locked)
                Tiles(buildList<@Composable (Modifier) -> Unit> {
                    add { Tile("Right now", home.totalWatts?.digits(0) ?: "–", "W", home.layout.plugNames, it) }
                    if (r.cost != null && r.rate != null) add { Tile("Cost", money(r.cost, r.currency, 0), "", "at ${money(r.rate, r.currency, 2)} a unit", it) }
                    for (x in home.layout.plugs) add { Plug(x, it) }
                })
                EnergyChart(r, range) { range = it }
            }
        }
    }
}

/** "€12", in the money HomeBot counts in. An older HomeBot does not say which that is. */
private fun money(v: Double, currency: String?, digits: Int): String = if (currency == null) v.digits(digits) else runCatching {
    android.icu.text.NumberFormat.getCurrencyInstance().apply { this.currency = android.icu.util.Currency.getInstance(currency); minimumFractionDigits = digits; maximumFractionDigits = digits }.format(v)
}.getOrElse { "${v.digits(digits)} $currency" }

/** Two beside each other on a phone, all in one row where there is room. */
@Composable
fun Tiles(list: List<@Composable (Modifier) -> Unit>) = BoxWithConstraints { val n = if (maxWidth > 700.dp) minOf(4, list.size) else 2
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (row in list.chunked(n)) Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) { row.forEach { it(Modifier.weight(1f).fillMaxHeight()) }; if (list.size > n) repeat(n - row.size) { Spacer(Modifier.weight(1f)) } } } }

/** A number worth a glance. `share` is of all the electricity; only the plugs have one. */
@Composable
fun Tile(name: String, value: String, unit: String, note: String, modifier: Modifier = Modifier, warn: Boolean = false, share: Float? = null, locked: Boolean = false) {
    val p = pal
    Column(modifier.card(pad = 15.dp).semantics(true) {}, Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) { T(name, 15, 600, modifier = Modifier.weight(1f), lines = 1); if (locked) Sym("lock", 16, p.muted) }
        Row { T(value, 30, 700, digits = true, tight = -0.03f, lines = 1, modifier = Modifier.alignByBaseline()); T(" $unit", 14, color = p.muted, lines = 1, modifier = Modifier.alignByBaseline()) }
        T(note, 14, if (warn) 600 else 400, if (warn) p.warn else p.muted, lines = 2)
        if (share != null) Meter(share, p.selection, Modifier.padding(top = 3.dp))
    }
}

/** A big number with what it counts, then a line below it. Room is kept, so touching the chart never moves it. */
@Composable
fun ChartHead(value: String, unit: String, line: String, colour: Color = pal.muted) = Column {
    Row { T(value, 42, 700, digits = true, tight = -0.03f, lines = 1, modifier = Modifier.alignByBaseline()); T("  $unit", 15, color = pal.muted, lines = 1, modifier = Modifier.alignByBaseline().weight(1f), shrink = 0.8f) }
    T(line, 15, 600, colour, lines = 1, shrink = 0.8f)
}

/** Columns, one a day or an hour. Each is built from the floor up out of `parts`. */
class Column1(val parts: List<Pair<Brush, Double>>, val label: String? = null, val behind: Double? = null)
@Composable
fun Columns(list: List<Column1>, picked: Int?, height: androidx.compose.ui.unit.Dp, about: String, pick: (Float?) -> Unit) {
    val p = pal; val few = list.size <= 7; val m = rememberTextMeasurer(); val style = TextStyle(p.ink, 13.sp, FontWeight(700), fontFamily = sans, fontFeatureSettings = "tnum")
    Canvas(Modifier.fillMaxWidth().height(height).scrub(pick).semantics { contentDescription = about }) {
        val top = maxOf(list.maxOfOrNull { c -> maxOf(c.parts.sumOf { it.second }, c.behind ?: 0.0) } ?: 0.0, 1e-6); val h = size.height - if (few) 22.dp.toPx() else 0f; val slot = size.width / maxOf(1, list.size); val w = if (few) minOf(slot * 0.62f, 56.dp.toPx()) else slot * 0.74f; val r = if (few) 9.dp.toPx() else 4.dp.toPx()
        list.forEachIndexed { i, c ->
            val a = if (picked == null || picked == i) 1f else 0.4f; val sum = c.parts.sumOf { it.second }; val x = i * slot + (slot - w) / 2; val back = c.behind
            if (few && back != null) drawPath(bar(x - 5.dp.toPx(), w, (h * back / top).toFloat(), size.height, r, r), p.muted.copy(alpha = 0.2f * a))
            if (c.parts.isEmpty()) return@forEachIndexed
            val tall = maxOf(3.dp.toPx(), (h * sum / top).toFloat()); val shape = bar(x, w, tall, size.height, r)
            if (c.parts.size == 1) drawPath(shape, c.parts[0].first, a)
            else clipPath(shape) { var y = size.height; for ((fill, v) in c.parts) { val t = (tall * v / maxOf(sum, 1e-9)).toFloat(); drawRect(fill, Offset(x, y - t), androidx.compose.ui.geometry.Size(w, maxOf(1f, t - 2.dp.toPx())), a); y -= t } }
            if (few && c.label != null) { val q = m.measure(c.label, style); drawText(q, topLeft = Offset(i * slot + (slot - q.size.width) / 2, size.height - tall - q.size.height - 3.dp.toPx()), alpha = a) }
        }
    }
}
/** The names below a chart: every day of a week, or only the ends of something longer. */
@Composable
fun Below(each: List<String>?, first: String, last: String) = Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { if (each != null) for (t in each) T(t, 13, color = pal.muted, align = TextAlign.Center, modifier = Modifier.weight(1f), lines = 1) else { T(first, 13, color = pal.muted); T(last, 13, color = pal.muted) } }

@Composable
private fun EnergyChart(r: EnergyReport, range: String, set: (String) -> Unit) = Card(gap = 14.dp) {
    val p = pal; var share by remember(r) { mutableStateOf<Float?>(null) }; val n = r.buckets.size; val day = r.range == "day"; val i = share?.let { minOf(n - 1, (it * n).toInt()) }; val b = i?.let(r.buckets::getOrNull)
    Segments(ranges, range, always = true) { set(it) }
    val c = r.comparison; val words = mapOf("day" to "in the last 24 hours", "week" to "in the last 7 days", "month" to "in the last 30 days")[r.range] ?: ""
    if (b != null) ChartHead(b.units?.let { if (day) (b.watts ?: 0.0).digits(0) else it.digits(2) } ?: "–", if (day) "watts" else "units", instant(b.start).let { if (day) it.local().say("EEEE") + ", " + hourText(it) else it.local().say("EEEE d MMMM") })
    else ChartHead(r.units.digits(1), "units $words", c?.first ?: "Not enough history to compare yet", if (c == null) p.muted else if (c.second) p.ok else p.warn)
    Columns(r.buckets.mapIndexed { k, x -> Column1(x.units?.let { listOf((if (k == n - 1) p.barNow else p.bars) to it) } ?: emptyList(), x.units?.digits(1), x.previous.takeIf { r.range == "week" }) }, i, 240.dp, "Electricity $words, ${r.units.digits(1)} units") { share = it }
    val first = r.buckets.firstOrNull()?.let { instant(it.start).local() }
    Below(if (r.range == "week") r.buckets.map { instant(it.start).local().say("EEE") } else null, if (day) "24 hours ago" else first?.say("d MMM") ?: "", if (day) "Now" else "Today")
    if (r.range == "week" && r.buckets.any { it.previous != null }) Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(16.dp, 8.dp).background(p.muted.copy(alpha = 0.35f), CircleShape)); T("Same day, week before", 13, color = p.muted) }
}
