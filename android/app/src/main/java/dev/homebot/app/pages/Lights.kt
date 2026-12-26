package dev.homebot.app.pages

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.*
import dev.homebot.app.R
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlin.math.floor
import kotlin.math.pow

private fun words(s: LampState?, lamp: Lamp) = if (s == null) "No answer" else if (!s.on) "Off" else if (lamp.dims) "${s.percent}%" else "On"

@Composable
fun LightsCard(open: (() -> Unit)? = null) {
    val home = LocalHome.current; val p = pal
    Card(fill = p.lights, ink = p.lightsInk, gap = 10.dp) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            CardTitle("Lights", open)
            Pill(if (home.lampsOn > 0) "All off" else "All on", fill = SolidColor(p.lightsTrack)) { home.allOffOrOn() }
        }
        for (l in home.lamps) LampRow(l)
        val painted = home.paintable
        if (painted.isNotEmpty()) T(if (painted.size == 1) "Colour for the ${painted[0].name.lowercase()} lamp" else if (painted.size == 2) "Colour for both dimmable lamps" else "Colour for the dimmable lamps", 14, color = p.lightsMuted, modifier = Modifier.padding(top = 4.dp))
        if (painted.isNotEmpty()) ColourRow(painted)
    }
}

@Composable
fun LampRow(lamp: Lamp) {
    val home = LocalHome.current; val p = pal; val s = home.state(lamp); val on = s?.on == true; val swatch by animateColorAsState(home.swatch(lamp), tween(300), label = "swatch")
    val haptic = LocalHapticFeedback.current
    Row(Modifier.fillMaxWidth().graphicsLayer { alpha = if (s == null) 0.55f else 1f }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Row(Modifier.tap("${lamp.name} lamp, ${words(s, lamp)}", on, s != null) { haptic.performHapticFeedback(if (on) HapticFeedbackType.ToggleOff else HapticFeedbackType.ToggleOn); home.toggle(lamp) }.then(if (lamp.dims) Modifier else Modifier.weight(1f)), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).background(if (!on) SolidColor(p.lightsTrack) else if (p.dark) SolidColor(swatch.softened(0.22f)) else SolidColor(Color.White), RoundedCornerShape(15.dp)), Alignment.Center) {
                Sym(lamp.symbol, 25, if (on) hex(if (p.dark) 0x3A1B00 else 0xA84A0C) else if (p.dark) p.muted else hex(0x8A5A3A))
            }
            Column(Modifier.width(78.dp)) { T(lamp.name, 16, 600, lines = 1); T(words(s, lamp), 15, color = p.lightsMuted, lines = 1, digits = true) }
        }
        if (lamp.dims) DimSlider(if (on) s.percent else 0, "${lamp.name} brightness", if (p.dark) SolidColor(swatch.softened(0.22f)) else SolidColor(Color.White), if (p.dark) p.track else hex(0xFFFFFF, 0.4f), if (p.dark) Color.White else hex(0xD96C2C), Modifier.weight(1f), s != null) { home.dim(lamp, it) }
        else BigSwitch(on, "${lamp.name} lamp", if (p.dark) hex(0xFFB760) else hex(0xD96C2C), p.lightsTrack, enabled = s != null) { home.toggle(lamp) }
    }
}

/** The colour choices. Over both lamps: one row that scrolls. In one lamp's card: rows of five. */
@Composable
fun ColourRow(lamps: List<Lamp>, onWhite: Boolean = false, rows: Boolean = false) {
    val home = LocalHome.current; val p = pal; val all = home.colours
    val used = lamps.mapNotNull { l -> home.state(l)?.takeIf { it.on }?.colour as? LampColour.Choice }.map { it.id }.toSet()
    @Composable fun Item(c: ColourChoice, m: Modifier) {
        val on = c.id in used; val shown = lamps.filter { l -> c.lamps.any { it.entity == l.entity } }.sortedBy { l -> c.lamps.indexOfFirst { it.entity == l.entity } }.ifEmpty { lamps }
        Column(m.tap("${c.name} light", on) { home.paint(lamps, c) }.background(if (on) (if (p.dark || onWhite) p.track else hex(0xFFFFFF, 0.42f)) else Color.Transparent, RoundedCornerShape(14.dp)).heightIn(min = 60.dp).padding(vertical = 5.dp), Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Pearl(c.look(shown.first())?.colour ?: Color.Gray, c.look(shown.last())?.colour ?: Color.Gray); T(c.name, 13, if (on) 700 else 400, lines = 1, shrink = 0.85f)
        }
    }
    if (rows) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { for (r in all.chunked(5)) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { r.forEach { Item(it, Modifier.weight(1f)) }; repeat(5 - r.size) { Spacer(Modifier.weight(1f)) } } }
    else BoxWithConstraints(Modifier.fillMaxWidth()) {
        val gap = 6.dp
        if (maxWidth >= 60.dp * all.size + gap * (all.size - 1)) Row(horizontalArrangement = Arrangement.spacedBy(gap)) { all.forEach { Item(it, Modifier.weight(1f)) } }
        else {
            // Sized so that the last one on screen is cut in half, which says there is more.
            val whole = maxOf(1f, floor((maxWidth + gap) / (64.dp + gap) - 0.5f)); val cell = (maxWidth - gap * whole) / (whole + 0.5f)
            val scroll = rememberScrollState(); val chosen = all.indexOfFirst { it.id in used }; val step = with(LocalDensity.current) { (cell + gap).roundToPx() }; var first by remember { mutableStateOf(true) }
            LaunchedEffect(chosen) { if (chosen >= 0) { val to = (chosen - 1).coerceAtLeast(0) * step; if (first) scroll.scrollTo(to) else scroll.animateScrollTo(to) }; first = false }
            Row(Modifier.horizontalScroll(scroll), Arrangement.spacedBy(gap)) { all.forEach { Item(it, Modifier.width(cell)) } }
        }
    }
}

/** The room as it is lit right now. The lamps on it can be tapped. */
@Composable
fun RoomPicture(modifier: Modifier = Modifier) {
    val home = LocalHome.current; val p = pal
    val base = rememberPicture(if (p.dark) R.drawable.room_night else R.drawable.room_day)
    val layers = mapOf("bed" to rememberPicture(R.drawable.room_bed), "table" to rememberPicture(R.drawable.room_table), "corner" to rememberPicture(R.drawable.room_corner))
    BoxWithConstraints(modifier.fillMaxWidth().clip(cardShape).background(if (p.dark) hex(0x141F42) else hex(0xDDE4E6))) {
        val w = maxWidth; val h = maxHeight; val small = w < 560.dp
        val glow = home.lamps.map { l ->
            val s = home.state(l)
            val a = animateFloatAsState(if (s?.on == true) (s.percent / 100f).pow(0.7f) * (if (p.dark) 1f else 0.45f) else 0f, tween(350), label = "glow"); val c = animateColorAsState(home.swatch(l), tween(350), label = "tint")
            Triple(layers[l.layer], a, c)
        }
        Canvas(Modifier.fillMaxSize().graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }) {
            base?.let { fill(it) }
            for ((i, a, c) in glow) if (i != null && a.value > 0.003f) fill(i, a.value, ColorFilter.tint(c.value, BlendMode.Modulate), BlendMode.Screen)
            drawRect(Brush.verticalGradient(0.5f to Color.Transparent, 1f to if (p.dark) hex(0x141F42, 0.75f) else hex(0xDDE4E6, 0.8f)))
        }
        for (l in home.lamps) {
            val s = home.state(l)
            Row(Modifier.centred(w * l.x, h * l.y).tap("${l.name} lamp, ${words(s, l)}", s?.on == true, s != null) { home.toggle(l) }.padding(vertical = 5.dp).height(34.dp).background(p.chip, CircleShape).padding(horizontal = 11.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).background(if (s?.on == true) home.swatch(l).softened(0.22f) else p.muted.copy(alpha = 0.6f), CircleShape))
                if (!small) T(l.name, 14, lines = 1); T(if (s == null) "–" else words(s, l), 14, 700, lines = 1, digits = true)
            }
        }
        if (home.layout.has("printer")) Row(Modifier.centred(w * 0.72f, h * 0.5f).height(30.dp).background(p.chip, CircleShape).padding(horizontal = 11.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { T("Printer", 13, 500); T(home.printerText, 13, color = p.muted, digits = true) }
        Row(Modifier.align(Alignment.BottomCenter).padding(10.dp), Arrangement.spacedBy(6.dp)) { for (m in home.modes) SceneButton(m, Modifier.weight(1f)) }
    }
}
private fun DrawScope.fill(i: ImageBitmap, a: Float = 1f, f: ColorFilter? = null, b: BlendMode = BlendMode.SrcOver) {
    val k = maxOf(size.width / i.width, size.height / i.height); val w = (size.width / k).toInt().coerceAtMost(i.width); val h = (size.height / k).toInt().coerceAtMost(i.height)
    drawImage(i, IntOffset((i.width - w) / 2, (i.height - h) / 2), IntSize(w, h), IntOffset.Zero, IntSize(size.width.toInt() + 1, size.height.toInt() + 1), a, colorFilter = f, blendMode = b, filterQuality = FilterQuality.Medium)
}
/** Puts the middle of something at a point. */
private fun Modifier.centred(x: Dp, y: Dp) = layout { m, _ -> val q = m.measure(Constraints()); layout(0, 0) { q.place(x.roundToPx() - q.width / 2, y.roundToPx() - q.height / 2) } }

@Composable
fun SceneButton(m: RoomMode, modifier: Modifier = Modifier) {
    val home = LocalHome.current; val p = pal; val on = home.mode == m.id; val haptic = LocalHapticFeedback.current; val c = if (on) Color.White else p.ink
    Column(modifier.tap(m.name, on) { haptic.performHapticFeedback(HapticFeedbackType.Confirm); home.run(m) }.background(if (on) p.selection else SolidColor(p.chip), RoundedCornerShape(18.dp)).heightIn(min = 64.dp).padding(vertical = 8.dp, horizontal = 3.dp), Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Sym(m.symbol, 23, c); T(m.name, 13, 600, c, lines = 1, shrink = 0.55f)
    }
}
@Composable
private fun SceneRow(m: RoomMode, modifier: Modifier = Modifier) {
    val home = LocalHome.current; val p = pal; val on = home.mode == m.id; val haptic = LocalHapticFeedback.current; val c = if (on) Color.White else p.ink
    Row(modifier.fillMaxWidth().tap("${m.name}. ${m.detail}", on) { haptic.performHapticFeedback(HapticFeedbackType.Confirm); home.run(m) }.card(if (on) p.selection else p.card, 14.dp, RoundedCornerShape(20.dp)), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        Sym(m.symbol, 26, if (on) Color.White else p.accent)
        Column(Modifier.weight(1f)) { T(m.name, 16, 600, c); T(m.detail, 14, color = if (on) Color.White.copy(alpha = 0.92f) else p.muted) }
        if (on) Sym("checkmark", 22, Color.White)
    }
}

@Composable
fun LightsPage() {
    val home = LocalHome.current
    Sheet("Lights") {
        Cards {
            LightsCard()
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { home.modes.forEach { SceneRow(it) } }
            for (l in home.paintable) Card(gap = 8.dp) { CardTitle("${l.name} colour"); ColourRow(listOf(l), onWhite = true, rows = true) }
        }
    }
}
