package dev.homebot.app.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

/** Words. `shrink` lets one line get smaller before it is cut, `digits` keeps numbers from jumping. */
@Composable
fun T(text: String, size: Number = 16, weight: Int = 400, color: Color = LocalInk.current, modifier: Modifier = Modifier, lines: Int = Int.MAX_VALUE, align: TextAlign = TextAlign.Unspecified, digits: Boolean = false, shrink: Float = 1f, tight: Float = 0f) {
    val s = size.toFloat()
    val style = TextStyle(color = color, fontSize = s.sp, fontWeight = FontWeight(weight), fontFamily = sans, textAlign = align, letterSpacing = tight.em, lineHeight = if (s > 28) 1.12.em else 1.28.em,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None), fontFeatureSettings = if (digits) "tnum" else null)
    BasicText(text, modifier, style, maxLines = lines, overflow = TextOverflow.Ellipsis, autoSize = if (shrink < 1f) TextAutoSize.StepBased((s * shrink).sp, s.sp, 0.5.sp) else null)
}

/** A picture by its name in HomeBot's language, see Symbols.kt. */
@Composable
fun Sym(name: String, size: Number = 20, color: Color = LocalInk.current, modifier: Modifier = Modifier) {
    val p = painterResource(symbol(name)); val f = remember(color) { ColorFilter.tint(color) }
    Canvas(modifier.size(size.toFloat().dp)) { with(p) { draw(this@Canvas.size, colorFilter = f) } }
}

/** A touch that gives a little. `always` works on frozen pages too: for going somewhere, not for changing something. */
fun Modifier.tap(label: String? = null, on: Boolean? = null, enabled: Boolean = true, always: Boolean = false, role: Role = Role.Button, act: () -> Unit): Modifier = composed {
    val touch = remember { MutableInteractionSource() }; val down by touch.collectIsPressedAsState()
    val s = animateFloatAsState(if (down) 1f else 0f, spring(0.7f, 900f), label = "press")
    graphicsLayer { val v = s.value; scaleX = 1 - 0.03f * v; scaleY = 1 - 0.03f * v; alpha = 1 - 0.15f * v }
        .clickable(touch, null, enabled && (always || !LocalFrozen.current), role = role, onClick = act)
        .then(if (label != null || on != null) Modifier.semantics(mergeDescendants = true) { label?.let { contentDescription = it }; on?.let { selected = it } } else Modifier)
}

val cardShape = RoundedCornerShape(26.dp)
fun Modifier.lift(shape: Shape, p: Palette, radius: Dp = 15.dp, y: Dp = 8.dp, alpha: Float = 0.10f) = if (p.dark) this else dropShadow(shape, Shadow(radius, color = hex(0x325096, alpha), offset = DpOffset(0.dp, y)))
fun Modifier.card(fill: Brush? = null, pad: Dp = 18.dp, shape: Shape = cardShape): Modifier = composed {
    val p = pal
    lift(shape, p).background(fill ?: p.card, shape).then(if (p.dark) Modifier.border(1.dp, Color.White.copy(alpha = 0.06f), shape) else Modifier).padding(pad)
}
@Composable
fun Card(modifier: Modifier = Modifier, fill: Brush? = null, pad: Dp = 18.dp, ink: Color = pal.ink, gap: Dp = 0.dp, content: @Composable ColumnScope.() -> Unit) =
    CompositionLocalProvider(LocalInk provides ink) { Column(modifier.fillMaxWidth().card(fill, pad), Arrangement.spacedBy(gap), content = content) }

@Composable
fun CardTitle(text: String, open: (() -> Unit)? = null, size: Int = 17) {
    if (open == null) Box(Modifier.heightIn(min = 40.dp), Alignment.CenterStart) { T(text, size, 700, modifier = Modifier.semantics { heading() }) }
    else Row(Modifier.tap("$text, open", always = true, act = open).heightIn(min = 44.dp).padding(end = 10.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { T(text, size, 700); Sym("chevron.right", 18, LocalInk.current.copy(alpha = 0.7f)) }
}

/** A choice of a few. The chosen one slides. */
@Composable
fun Segments(options: List<Pair<String, String>>, selected: String?, modifier: Modifier = Modifier, track: Color = pal.track, ink: Color = pal.ink, always: Boolean = false, size: Int = 14, pick: (String) -> Unit) {
    val p = pal; val at = options.indexOfFirst { it.first == selected }; val x = remember { Animatable(at.toFloat()) }; val haptic = LocalHapticFeedback.current
    LaunchedEffect(at) { if (at >= 0) if (x.value < 0) x.snapTo(at.toFloat()) else x.animateTo(at.toFloat(), spring(0.8f, 500f)) }
    val r = RoundedCornerShape(16.dp)
    Box(modifier.clip(r).background(track).padding(3.dp)) {
        if (at >= 0) Box(Modifier.matchParentSize().layoutShare(options.size) { x.value.coerceAtLeast(0f) }.background(p.segment, RoundedCornerShape(13.dp)))
        Row {
            for ((id, name) in options) Box(Modifier.weight(1f).height(44.dp).tap(name, id == selected, always = always, role = Role.Tab) { if (id != selected) { haptic.performHapticFeedback(HapticFeedbackType.SegmentTick); pick(id) } }.padding(horizontal = 4.dp), Alignment.Center) {
                T(name, size, 600, if (id == selected) p.segmentInk else ink, lines = 1, shrink = 0.75f, align = TextAlign.Center)
            }
        }
    }
}
/** One share of the width, moved along by whole shares while being placed, so sliding never measures again. */
private fun Modifier.layoutShare(n: Int, at: () -> Float) = layout { m, c ->
    val w = c.maxWidth / n; val q = m.measure(c.copy(minWidth = w, maxWidth = w))
    layout(c.maxWidth, q.height) { q.placeWithLayer(0, 0) { translationX = at() * w } }
}

/** Follows the finger exactly. A drag that starts up or down belongs to the page, so scrolling never changes a lamp. */
@Composable
fun DimSlider(value: Int, label: String, fill: Brush, track: Color, thumb: Color, modifier: Modifier = Modifier, enabled: Boolean = true, height: Dp = 44.dp, change: (Int) -> Unit) {
    var held by remember { mutableStateOf<Float?>(null) }; val haptic = LocalHapticFeedback.current
    val say by rememberUpdatedState(change); val live = enabled && !LocalFrozen.current
    val shown = animateFloatAsState(value / 100f, tween(220), label = "dim")
    val shape = RoundedCornerShape(14.dp)
    Canvas(modifier.height(height).clip(shape).background(track).then(if (!live) Modifier else Modifier.pointerInput(Unit) {
        detectTapGestures { o -> haptic.performHapticFeedback(HapticFeedbackType.SegmentTick); say((o.x / size.width * 100).roundToInt().coerceIn(0, 100)) }
    }.pointerInput(Unit) {
        var last = -1
        detectHorizontalDragGestures({ last = -1 }, { held = null }, { held = null }) { c, _ ->
            c.consume(); val v = (c.position.x / size.width).coerceIn(0f, 1f); held = v; val n = (v * 100).roundToInt()
            if (n != last) { if (last >= 0 && n / 10 != last / 10) haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick); last = n; say(n) }
        }
    }).semantics {
        contentDescription = label; progressBarRangeInfo = ProgressBarRangeInfo(value.toFloat(), 0f..100f); stateDescription = "$value%"
        setProgress { say(it.roundToInt().coerceIn(0, 100)); true }
    }) {
        val v = held ?: shown.value; val least = 22.dp.toPx(); val w = if (v > 0.005f) maxOf(least, size.width * v) else 0f
        if (w > 0) drawRect(fill, size = Size(w, size.height))
        drawRoundRect(thumb, Offset(if (w > 0) w - 11.dp.toPx() else 7.dp.toPx(), (size.height - 20.dp.toPx()) / 2), Size(4.dp.toPx(), 20.dp.toPx()), CornerRadius(2.dp.toPx()))
    }
}
private fun CornerRadius(r: Float) = androidx.compose.ui.geometry.CornerRadius(r, r)

@Composable
fun BigSwitch(on: Boolean, label: String, tint: Color, off: Color, modifier: Modifier = Modifier, enabled: Boolean = true, flip: () -> Unit) {
    val x by animateFloatAsState(if (on) 1f else 0f, spring(0.75f, 600f), label = "switch"); val haptic = LocalHapticFeedback.current
    Canvas(modifier.size(70.dp, 42.dp).tap(enabled = enabled, role = Role.Switch) { haptic.performHapticFeedback(if (on) HapticFeedbackType.ToggleOff else HapticFeedbackType.ToggleOn); flip() }
        .semantics { contentDescription = label; toggleableState = androidx.compose.ui.state.ToggleableState(on) }.alpha(if (enabled) 1f else 0.5f)) {
        drawRoundRect(lerp(off, tint, x), cornerRadius = CornerRadius(size.height / 2))
        val r = size.height / 2 - 4.dp.toPx()
        drawCircle(Color.White, r, Offset(size.height / 2 + (size.width - size.height) * x, size.height / 2))
    }
}
private fun Modifier.alpha(a: Float) = if (a == 1f) this else graphicsLayer { alpha = a }

/** A shaded ball in one or two colours, softened with cream so that bright colours sit well on the cards. */
@Composable
fun Pearl(from: Color, to: Color, size: Dp = 30.dp, modifier: Modifier = Modifier) = Box(modifier.size(size).drawWithCache {
    val s = this.size.width; val r = s / 2
    val body = Brush.linearGradient(listOf(from.softened(0.22f), to.softened(0.3f)), Offset.Zero, Offset(s, s))
    val shine = Brush.radialGradient(listOf(Color.White.copy(alpha = 0.75f), Color.White.copy(alpha = 0f)), Offset(s * 0.32f, s * 0.26f), s * 0.42f)
    val shade = Brush.radialGradient(0f to Color.Transparent, 0.45f to Color.Transparent, 1f to hex(0x5A1E00, 0.16f), center = Offset(s * 0.4f, s * 0.36f), radius = s * 0.72f)
    val under = to.softened(0.35f, 0x7A3200); val low = Brush.radialGradient(listOf(under.copy(alpha = 0.38f), under.copy(alpha = 0f)), Offset(r, r + s * 0.1f), r * 1.2f)
    onDrawBehind { drawCircle(low, r * 1.2f, Offset(r, r + s * 0.1f)); drawCircle(body); drawCircle(shine); drawCircle(shade) }
})

/** A bar that is partly full. */
@Composable
fun Meter(share: Float, fill: Brush, modifier: Modifier = Modifier, height: Dp = 8.dp, track: Color = pal.track) {
    val v = animateFloatAsState(share.coerceIn(0f, 1f), tween(500, easing = FastOutSlowInEasing), label = "meter")
    Canvas(modifier.fillMaxWidth().height(height)) { val c = CornerRadius(size.height / 2); drawRoundRect(track, cornerRadius = c); drawRoundRect(fill, size = Size(maxOf(size.height, size.width * v.value), size.height), cornerRadius = c) }
}

/** A round turning line while something is on its way. */
@Composable
fun Waiting(color: Color = pal.accent, size: Dp = 24.dp, modifier: Modifier = Modifier) {
    val t = rememberInfiniteTransition(label = "wait").animateFloat(0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "turn")
    Canvas(modifier.size(size).semantics { contentDescription = "Loading" }) { val w = this.size.width * 0.12f; drawArc(color, t.value, 260f, false, Offset(w / 2, w / 2), Size(this.size.width - w, this.size.height - w), style = Stroke(w, cap = StrokeCap.Round)) }
}

@Composable
fun RoundButton(symbol: String, label: String, modifier: Modifier = Modifier, size: Dp = 44.dp, icon: Number = 22, fill: Brush? = null, color: Color = if (fill == null) LocalInk.current else Color.White, enabled: Boolean = true, always: Boolean = false, act: () -> Unit) =
    Box(modifier.tap(label, enabled = enabled, always = always, act = act).size(size).then(if (fill != null) Modifier.background(fill, CircleShape) else Modifier).alpha(if (enabled) 1f else 0.35f), Alignment.Center) { Sym(symbol, icon, color) }

@Composable
fun Pill(text: String, modifier: Modifier = Modifier, symbol: String? = null, fill: Brush = SolidColor(pal.track), color: Color = LocalInk.current, size: Int = 15, enabled: Boolean = true, always: Boolean = false, on: Boolean? = null, act: () -> Unit) =
    Row(modifier.tap(text, on, enabled, always, act = act).heightIn(min = 44.dp).background(fill, CircleShape).padding(horizontal = 16.dp).alpha(if (enabled) 1f else 0.45f), Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        symbol?.let { Sym(it, 19, color) }; T(text, size, 600, color, lines = 1)
    }

@Composable
fun StatusRow(symbol: String, name: String, value: String, modifier: Modifier = Modifier, color: Color = pal.muted) = Row(modifier.fillMaxWidth().heightIn(min = 48.dp).semantics(true) {}, Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
    Box(Modifier.size(40.dp).background(pal.track, RoundedCornerShape(13.dp)), Alignment.Center) { Sym(symbol, 20, pal.accent) }
    T(name, 15, 600, modifier = Modifier.weight(1f)); T(value, 15, color = color, lines = 1, digits = true)
}

@Composable
fun Backdrop() {
    val p = pal
    Box(Modifier.fillMaxSize().drawWithCache {
        if (p.dark) { val b = diagonal(0f to 0x101B3C, 0.55f to 0x0C1430, 1f to 0x1B1838); onDrawBehind { drawRect(b) } }
        else {
            val r = maxOf(size.width, size.height) * 0.5f
            val a = Brush.radialGradient(listOf(hex(0xFFE1D2), hex(0xFFE1D2, 0f)), Offset(size.width, 0f), r); val b = Brush.radialGradient(listOf(hex(0xCFE6FF), hex(0xCFE6FF, 0f)), Offset(0f, size.height), r)
            onDrawBehind { drawRect(p.ground); drawRect(a); drawRect(b) }
        }
    })
}

private class Span : ParentDataModifier { override fun Density.modifyParentData(parentData: Any?) = this@Span }
/** This card takes the whole width, also where there are two columns. */
fun Modifier.span(): Modifier = this.then(Span())
/** One column on a phone; two where there is room, each card going under the shorter one. */
@Composable
fun Cards(modifier: Modifier = Modifier, gap: Dp = 14.dp, column: Dp = 340.dp, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { ms, c ->
    val g = gap.roundToPx(); val n = if (c.maxWidth >= column.roundToPx() * 2 + g) 2 else 1; val w = (c.maxWidth - g * (n - 1)) / n
    val y = IntArray(n); val at = ArrayList<IntOffset>(ms.size)
    val ps = ms.map { m ->
        val full = n == 1 || m.parentData is Span; val q = m.measure(c.copy(minWidth = if (full) c.maxWidth else w, maxWidth = if (full) c.maxWidth else w, minHeight = 0))
        if (q.height == 0) at += IntOffset.Zero
        else if (full) { val top = y.max(); at += IntOffset(0, top); y.fill(top + q.height + g) }
        else { val k = y.indices.minBy { y[it] }; at += IntOffset(k * (w + g), y[k]); y[k] += q.height + g }
        q
    }
    layout(c.maxWidth, (y.max() - g).coerceAtLeast(0)) { ps.forEachIndexed { i, q -> q.place(at[i]) } }
}

/** Runs now and again while this is on screen and the app is open. */
@Composable
fun Every(ms: Long, vararg keys: Any?, block: suspend CoroutineScope.() -> Unit) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, *keys) { owner.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { block(); delay(ms) } } }
}
/** The time, read again every so often while on screen. */
@Composable
fun rememberNow(ms: Long = 1000, run: Boolean = true): State<Long> {
    val s = remember { mutableLongStateOf(System.currentTimeMillis()) }
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, ms, run) { owner.repeatOnLifecycle(Lifecycle.State.STARTED) { do { s.longValue = System.currentTimeMillis(); delay(ms) } while (run) } }
    return s
}
@Composable fun Dp.px(): Float = with(LocalDensity.current) { toPx() }
