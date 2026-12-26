package dev.homebot.app.pages

import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*

// What the music and the cinema remote have in common.

fun playTime(s: Double): String { val n = s.toInt().coerceAtLeast(0); return if (n >= 3600) "%d:%02d:%02d".format(n / 3600, n / 60 % 60, n % 60) else "%d:%02d".format(n / 60, n % 60) }

/** Where it is, white on a picture. Drag it, or tap where it should be. `marks` are parts that can be skipped, from 0 to 1. */
@Composable
fun SeekLine(at: Double, duration: Double, label: String, enabled: Boolean = true, step: Double = 15.0, marks: List<Pair<Float, Float>> = emptyList(), seek: (Double) -> Unit) {
    var held by remember { mutableStateOf<Float?>(null) }; val go by rememberUpdatedState(seek); val long by rememberUpdatedState(duration); val live = enabled && duration > 0 && !LocalFrozen.current
    val share = held ?: if (duration > 0) (at / duration).toFloat().coerceIn(0f, 1f) else 0f; val now = share * duration
    Column {
        Canvas(Modifier.fillMaxWidth().height(36.dp).then(if (!live) Modifier else Modifier.pointerInput(Unit) { detectTapGestures { go((it.x / size.width).coerceIn(0f, 1f) * long) } }
            .pointerInput(Unit) { detectHorizontalDragGestures({ }, { held?.let { go(it * long) }; held = null }, { held = null }) { c, _ -> c.consume(); held = (c.position.x / size.width).coerceIn(0f, 1f) } })
            .semantics { contentDescription = label; stateDescription = playTime(now); progressBarRangeInfo = ProgressBarRangeInfo(share, 0f..1f); setProgress { go(it * long.toFloat().toDouble()); true } }) {
            val h = 8.dp.toPx(); val y = (size.height - h) / 2; val r = CornerRadius(h / 2); val x = size.width * share; val k = 10.dp.toPx()
            drawRoundRect(Color.White.copy(alpha = 0.3f), Offset(0f, y), Size(size.width, h), r)
            for ((a, b) in marks) drawRoundRect(gold, Offset(size.width * a, y), Size(maxOf(5.dp.toPx(), size.width * (b - a)), h), r)
            drawRoundRect(Color.White, Offset(0f, y), Size(maxOf(h, x), h), r); drawCircle(Color.White, k, Offset(x.coerceIn(k, size.width - k), size.height / 2))
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { T(playTime(now), 14, 600, digits = true); T(playTime(duration), 14, 600, digits = true) }
    }
}
val gold = hex(0xFFC14D)

/** Choices in a row that can be pushed along. */
@Composable
fun Picks(options: List<Pair<String, String>>, selected: String?, modifier: Modifier = Modifier, pick: (String) -> Unit) {
    val s = rememberScrollState()
    Row(modifier.fillMaxWidth().horizontalScroll(s), Arrangement.spacedBy(8.dp)) { for ((id, name) in options) { val on = id == selected; val seen = remember { BringIntoViewRequester() }; LaunchedEffect(on) { if (on && id != options.first().first) seen.bringIntoView() }; Pill(name, Modifier.bringIntoViewRequester(seen), fill = if (on) pal.selection else SolidColor(pal.track), color = if (on) Color.White else pal.ink, always = true, on = on) { pick(id) } } }
}
/** The inside of a small sheet. */
@Composable
fun SheetBody(title: String?, content: @Composable ColumnScope.() -> Unit) = CompositionLocalProvider(LocalInk provides pal.ink) { Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 20.dp), Arrangement.spacedBy(10.dp)) { if (title != null) T(title, 20, 700, modifier = Modifier.padding(bottom = 4.dp).semantics { heading() }); content() } }
@Composable
fun SheetRow(text: String, symbol: String? = null, on: Boolean = false, note: String? = null, act: () -> Unit) {
    val p = pal; val c = if (on) Color.White else p.ink
    Row(Modifier.fillMaxWidth().tap(text, on, act = act).background(if (on) p.selection else SolidColor(p.track), RoundedCornerShape(17.dp)).heightIn(min = 54.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { symbol?.let { Sym(it, 22, c) }; T(text, 16, 600, c, Modifier.weight(1f)); note?.let { T(it, 14, color = c.copy(alpha = 0.8f)) } }
}
@Composable
fun SearchField(text: String, hint: String, modifier: Modifier = Modifier, change: (String) -> Unit) {
    val p = pal; val focus = androidx.compose.ui.platform.LocalFocusManager.current
    Row(modifier.fillMaxWidth().lift(CircleShape, p).background(p.card, CircleShape).padding(start = 18.dp, end = 4.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Sym("magnifyingglass", 20, p.muted); Field(text, hint, Modifier.weight(1f), action = androidx.compose.ui.text.input.ImeAction.Search, plain = true, go = { focus.clearFocus() }, change = change)
        if (text.isNotEmpty()) RoundButton("xmark.circle.fill", "Clear", color = p.muted, always = true) { change("") }
    }
}
