package dev.homebot.app.talk

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.pages.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import java.text.BreakIterator
import java.time.Instant
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private val glass = SolidColor(Color.White.copy(alpha = 0.18f))

@Composable
fun TalkView(talk: Talk) {
    val c = LocalContext.current; val home = LocalHome.current; val haptic = LocalHapticFeedback.current; val prefs = home.vault!!.prefs
    var night by remember { mutableStateOf(prefs.getBoolean("talkNight", false)) }
    val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { talk.listen() }
    LaunchedEffect(Unit) { if (!home.demo && c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) mic.launch(Manifest.permission.RECORD_AUDIO) }
    LaunchedEffect(talk.cards.firstOrNull()?.id) { if (talk.cards.isNotEmpty()) haptic.performHapticFeedback(HapticFeedbackType.ContextClick) }
    BackHandler { talk.close() }
    CompositionLocalProvider(LocalInk provides Color.White) {
        BoxWithConstraints(Modifier.fillMaxSize().background(hex(if (night) 0x0B1230 else 0x3B49D8))) {
            val w = maxWidth; val typing = with(LocalDensity.current) { WindowInsets.ime.getBottom(this).toDp() }; val h = maxHeight - typing; val up = typing > 90.dp; val wide = w > maxHeight; val busy = talk.cards.isNotEmpty() || talk.ask != null || talk.seeing
            val stageW = if (wide && busy) w * 0.5f else w; val stageH = if (wide || !busy) h else h * 0.44f; val least = min(stageW.value, stageH.value).dp
            val r = least * (if (busy) (if (wide) 0.205f else 0.2f) else if (wide) 0.215f else if (up) 0.2f else 0.24f); val x = stageW / 2; val y = stageH * (if (wide) 0.36f else if (busy) 0.39f else 0.38f)
            with(LocalDensity.current) { TalkBackdrop(night, talk.phase, talk.tint, x.toPx(), y.toPx(), r.toPx(), talk.level, Modifier.fillMaxSize()) }
            val top by animateDpAsState(y + r + if (busy) 18.dp else 38.dp, spring(0.82f, 180f), label = "words")
            Box(Modifier.width(stageW).offset(y = top).height(max(if (up) 40f else 110f, (stageH - top).value - if (up) 96 else if (wide || !busy) 130 else 4).dp).padding(horizontal = 26.dp), Alignment.TopCenter) { Words(talk, busy || up, !up) }
            if (busy) {
                val p = if (night) Palette.Night else Palette.Day
                CompositionLocalProvider(LocalPalette provides p, LocalInk provides p.ink) {
                    Column((if (wide) Modifier.align(Alignment.CenterEnd).width(w * 0.5f).safeDrawingPadding().padding(end = 20.dp) else Modifier.padding(top = stageH).navigationBarsPadding().padding(bottom = 92.dp).padding(horizontal = 16.dp)).fillMaxHeight().verticalScroll(rememberScrollState()).padding(vertical = 4.dp),
                        Arrangement.spacedBy(14.dp, if (wide) Alignment.CenterVertically else Alignment.Top)) {
                        Pop(talk.seeing) { EyesCard(talk, talk.cards.isNotEmpty() || talk.ask != null) }
                        talk.ask?.let { a -> key(a.id) { Pop { AskCard(a.text) { talk.answer(it) } } } }
                        for (card in talk.cards) key(card.id) { Pop { TalkCardView(card) } }
                    }
                }
            }
            if (!busy) Pill(if (night) "Night" else "Aurora", Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(14.dp), "paintpalette", glass, always = true) { night = !night; prefs.edit().putBoolean("talkNight", night).apply() }
            Controls(talk, Modifier.align(Alignment.BottomCenter))
        }
    }
}

@Composable
private fun Controls(talk: Talk, modifier: Modifier) {
    val c = LocalContext.current; var typing by remember { mutableStateOf(false) }; var draft by remember { mutableStateOf("") }; val focus = remember { FocusRequester() }; val demo = LocalHome.current.demo
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) talk.toggleEyes() else talk.stopEyes("The camera is off for HomeBot. Turn it on in Settings, Apps, HomeBot.") }
    fun eyes() { if (talk.seeing || talk.sampleSight || demo || c.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) talk.toggleEyes() else camera.launch(Manifest.permission.CAMERA) }
    @Composable fun Round(symbol: String, name: String, on: Boolean = false, act: () -> Unit) = RoundButton(symbol, name, size = 60.dp, icon = 28, fill = SolidColor(Color.White.copy(alpha = if (on) 1f else 0.2f)), color = if (on) pal.segmentInk else Color.White, always = true, act = act)
    Column(modifier.navigationBarsPadding().imePadding().padding(horizontal = 16.dp).padding(bottom = 20.dp), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
        if (talk.isOver) Box(Modifier.tap("Talk again", always = true) { typing = false; talk.start() }.height(56.dp).background(Color.White, CircleShape).padding(horizontal = 28.dp), Alignment.Center) { T("Talk again", 17, 700, pal.segmentInk) }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (typing && !talk.isOver) {
                fun send() { talk.type(draft); draft = ""; typing = false }
                CompositionLocalProvider(LocalPalette provides Palette.Night) { Field(draft, "Type to ${talk.name}", Modifier.weight(1f).widthIn(max = 460.dp).focusRequester(focus).height(60.dp).background(Color.White.copy(alpha = 0.22f), CircleShape).padding(horizontal = 22.dp), action = ImeAction.Send, plain = true, go = ::send) { draft = it } }
                LaunchedEffect(Unit) { focus.requestFocus() }
            }
            if (!talk.isOver && !typing) {
                Round(if (talk.muted) "mic.slash.fill" else "mic.fill", if (talk.muted) "Turn the microphone on" else "Turn the microphone off", talk.muted) { talk.toggleMute() }
                Round(if (talk.seeing) "video.fill" else "video", if (talk.seeing) "Turn the camera off" else "Show ${talk.name} something", talk.seeing) { eyes() }
            }
            if (!talk.isOver) Round(if (typing) "mic.fill" else "keyboard", if (typing) "Back to talking" else "Type instead") { typing = !typing }
            RoundButton("xmark", "End the talk", size = 60.dp, icon = 28, fill = SolidColor(hex(0xE5484D)), always = true) { talk.close() }
        }
    }
}

/** What was said, and what she is doing about it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Words(talk: Talk, small: Boolean, hints: Boolean) {
    val untouched = talk.phase == Talk.Phase.Listening && talk.heard.isEmpty() && talk.said.isEmpty() && talk.cards.isEmpty()
    val state = when (val p = talk.phase) {
        Talk.Phase.Connecting -> "One moment…"
        Talk.Phase.Listening -> if (talk.muted) "Your microphone is off" else if (talk.said.isEmpty() && talk.heard.isEmpty()) "I’m listening" else null
        is Talk.Phase.Over -> p.why
        else -> null
    }
    val at = rememberScrollState(); LaunchedEffect(at.maxValue, talk.said) { at.animateScrollTo(at.maxValue) } // the newest words stay in view
    Column(Modifier.fillMaxWidth().verticalScroll(at), Arrangement.spacedBy(if (small) 8.dp else 14.dp), Alignment.CenterHorizontally) {
        if (talk.heard.isNotEmpty()) T(if (talk.heard.length > 90) "…" + talk.heard.takeLast(88) else talk.heard, if (small) 15 else 17, 500, Color.White.copy(alpha = 0.86f), align = TextAlign.Center, lines = 2)
        state?.let { T(it, if (small) 19 else 24, 600, align = TextAlign.Center) }
        if (talk.said.isNotEmpty()) T(tail(talk.said), if (small) (if (tail(talk.said).length > 95) 16 else 20) else if (tail(talk.said).length > 170) 22 else 27, 700, align = TextAlign.Center, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        talk.work?.let { Row(Modifier.height(42.dp).background(glass, CircleShape).padding(horizontal = 18.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Waiting(Color.White, 18.dp); T(it, 15, 600) } }
        if (!talk.isOver) for ((m, s) in listOf(talk.eyesProblem to "video.slash", talk.micProblem to "mic.slash")) if (m != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Sym(s, 20); T(m, 15, 500) }
        if (untouched && hints) FlowRow(Modifier.padding(top = 6.dp), Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(10.dp)) {
            for (s in LocalHome.current.layout.talkExamples) Pill(s, fill = glass, always = true) { talk.type(s) }
        }
    }
}
/** The last two sentences, so a long answer scrolls by like subtitles. */
fun tail(s: String): String { val b = BreakIterator.getSentenceInstance(); b.setText(s); b.last(); b.previous(); val at = b.previous(); return if (at == BreakIterator.DONE) s.trim() else s.substring(at).trim() }

// Cards

@Composable
private fun Pop(on: Boolean = true, content: @Composable () -> Unit) {
    val s = remember { MutableTransitionState(false) }; s.targetState = on
    AnimatedVisibility(s, enter = scaleIn(spring(0.7f, 260f), 0.7f) + fadeIn(tween(200)) + expandVertically(spring(0.85f, 300f)), exit = scaleOut(targetScale = 0.92f) + fadeOut() + shrinkVertically()) { content() }
}
/** Brings the rows of a card in one after another. */
@Composable
private fun Appear(order: Int, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val v = remember { Animatable(0f) }; LaunchedEffect(Unit) { delay(120L + order * 80); v.animateTo(1f, spring(0.75f, 260f)) }
    Box(modifier.graphicsLayer { alpha = v.value.coerceIn(0f, 1f); translationY = (1 - v.value) * 16.dp.toPx() }) { content() }
}

@Composable
private fun AskCard(text: String, answer: (Boolean) -> Unit) = Card(gap = 14.dp, pad = 22.dp) {
    val p = pal
    T("Shall I go ahead?", 20, 700); T("This will $text.", 16, color = p.muted)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val s = RoundedCornerShape(18.dp)
        Box(Modifier.weight(1f).tap("Yes, do it", always = true) { answer(true) }.height(54.dp).background(p.selection, s), Alignment.Center) { T("Yes, do it", 17, 700, Color.White) }
        Box(Modifier.weight(1f).tap("No", always = true) { answer(false) }.height(54.dp).background(p.track, s), Alignment.Center) { T("No", 17, 700) }
    }
}

@Composable
private fun TalkCardView(card: TalkCard) {
    val home = LocalHome.current; val p = pal
    when (val k = card.kind) {
        is TalkCard.Devices -> Devices(k.ids)
        TalkCard.Music -> MusicCard {}
        TalkCard.Camera -> RoomCamera()
        TalkCard.Printer -> if (home.printer.isPrinting) PrintCard {} else Card { StatusRow("cube.transparent", "3D printer", home.printerText) }
        is TalkCard.Titles -> Card(gap = 14.dp) {
            T(k.title, 18, 700)
            k.list.forEachIndexed { i, x -> Appear(i) { Row(Modifier.semantics(true) {}, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Box(Modifier.size(62.dp, 92.dp).clip(RoundedCornerShape(12.dp)).background(diagonal(0xC04BE8, 0x6A40F0)), Alignment.Center) { Sym(if (x.series) "tv" else "film", 24, Color.White); x.imdb?.let { WebPicture("https://images.metahub.space/poster/small/$it/img", Modifier.fillMaxSize()) } }
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { T(x.name, 16, 600, lines = 2); T(listOfNotNull(x.episode ?: x.year?.toString(), x.minutesLeft?.let { "$it min left" }, if (x.saved) "ready to watch" else null).joinToString(", "), 14, color = p.muted) }
                x.rating?.let { Sym("star.fill", 17, p.warn); T(it.digits(1), 15, 700, p.warn) }
            } } }
        }
        is TalkCard.Shown -> Shown(k, hex(card.tint))
        is TalkCard.Chart -> TalkChart(k)
    }
}

/** The real controls, so a wrong guess is one touch away from right. */
@Composable
private fun Devices(ids: List<String>) {
    val home = LocalHome.current; val p = pal; val lamps = home.lamps.filter { it.entity in ids }; val rest = ids.filter { id -> home.lamp(id) == null && id != Monitor.ID && id != home.layout.purifier }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (lamps.isNotEmpty()) Card(fill = p.lights, ink = p.lightsInk, gap = 14.dp) { lamps.forEachIndexed { i, l -> Appear(i) { LampRow(l) } } }
        val m = home.monitor; if (Monitor.ID in ids && m != null) MonitorControls(m)
        if (home.layout.purifier in ids) Card(fill = p.air, ink = p.airInk, gap = 12.dp) { T("Air purifier", 18, 700); AirModes() }
        if (rest.isNotEmpty()) Card { rest.forEach { StatusRow("powerplug", home.entities[it]?.name ?: "Device", home.entities[it]?.state.orEmpty().capital()) } }
    }
}

/** A card Gemini composed itself: it chooses the layout, the app draws it. */
@Composable
private fun Shown(k: TalkCard.Shown, tint: Color) = Card(gap = 14.dp, pad = 20.dp) {
    val p = pal
    T(k.title, 20, 700)
    when (k.layout) {
        "tiles" -> for ((r, row) in k.items.chunked(if (k.items.size == 1) 1 else 2).withIndex()) Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
            row.forEachIndexed { i, x -> Appear(r * 2 + i, Modifier.weight(1f).fillMaxHeight()) { Column(Modifier.fillMaxSize().background(tint.copy(alpha = if (p.dark) 0.2f else 0.11f), RoundedCornerShape(18.dp)).heightIn(min = 92.dp).padding(14.dp), Arrangement.spacedBy(4.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) { x.symbol?.takeIf { it in symbols }?.let { Sym(it, 18, tint) }; T(x.label, 14, 500, p.muted, lines = 1) }
                T(x.value ?: x.detail ?: "", 23, 700, lines = 2, shrink = 0.6f); if (x.value != null) x.detail?.let { T(it, 13, color = p.muted, lines = 2) }
            } } }
            if (row.size == 1 && k.items.size > 1) Spacer(Modifier.weight(1f))
        }
        "bars" -> { val most = max(k.items.mapNotNull { it.number }.maxOrNull() ?: 1.0, 0.0001)
            k.items.forEachIndexed { i, x -> Appear(i) { Column(Modifier.semantics(true) {}, Arrangement.spacedBy(6.dp)) { Row { T(x.label, 15, 500, modifier = Modifier.weight(1f)); T(x.value ?: x.number?.short() ?: "", 15, 700) }; Meter((max(0.0, x.number ?: 0.0) / most).toFloat(), Brush.horizontalGradient(listOf(tint.copy(alpha = 0.65f), tint)), height = 12.dp) } } } }
        else -> k.items.forEachIndexed { i, x -> Appear(i) { Row(Modifier.semantics(true) {}, Arrangement.spacedBy(13.dp)) {
            val c = if (p.dark) Color.White else p.segmentInk; val s = x.symbol?.takeIf { it in symbols }
            Box(Modifier.size(38.dp).background(tint.copy(alpha = if (p.dark) 0.45f else 0.28f), RoundedCornerShape(13.dp)), Alignment.Center) { if (k.layout == "steps") T("${i + 1}", 16, 700, c) else if (s != null) Sym(s, 20, c) else Box(Modifier.size(8.dp).background(c, CircleShape)) }
            Column(Modifier.weight(1f).heightIn(min = 38.dp), Arrangement.Center) { T(x.label, 16, 600); x.detail?.let { T(it, 14, color = p.muted) } }
            x.value?.let { Box(Modifier.heightIn(min = 38.dp).widthIn(max = 130.dp), Alignment.CenterEnd) { T(it, 15, 600, p.muted, align = TextAlign.End) } }
        } } }
    }
    if (k.note.isNotEmpty()) T(k.note, 14, color = p.muted)
}

/** Recorded readings: bars for electricity, a line for the air. Missing time stays empty. */
@Composable
private fun TalkChart(k: TalkCard.Chart) = Card(gap = 10.dp, pad = 20.dp) {
    val p = pal; val grown = remember { Animatable(0f) }; LaunchedEffect(Unit) { delay(200); grown.animateTo(1f, spring(0.8f, 120f)) }
    val span = mapOf("day" to "the last 24 hours", "week" to "the last 7 days", "month" to "the last 30 days")[k.range] ?: k.range
    T((mapOf("power" to LocalHome.current.layout.plugNames.ifEmpty { "Electricity" }, "dust" to "Fine dust", "temperature" to "Air temperature", "humidity" to "Humidity")[k.what] ?: k.what) + ", " + span, 15, 700)
    Row { T(k.headline?.short() ?: "–", 38, 700, tight = -0.02f, modifier = Modifier.alignByBaseline()); T(" ${k.unit}${if (k.what == "power") "" else " on average"}", 16, 600, p.muted, Modifier.alignByBaseline()) }
    if (k.headline != null && k.before != null && k.before > 0) { val d = ((k.headline - k.before) / k.before * 100).roundToInt(); T(if (d == 0) "Same as before" else "${abs(d)}% ${if (d < 0) "less" else "more"} than before", 14, 600, p.muted) }
    val v = k.points.map { it.value }; val known = v.filterNotNull()
    Canvas(Modifier.fillMaxWidth().height(130.dp)) {
        if (k.what == "power") { val most = max(known.maxOrNull() ?: 1.0, 0.001); val slot = size.width / v.size; val w = slot * 0.76f; val r = if (v.size > 10) 4.dp.toPx() else 9.dp.toPx()
            v.forEachIndexed { i, x -> if (x != null) drawPath(bar(i * slot + (slot - w) / 2, w, max(4.dp.toPx(), (size.height * x / most * grown.value.coerceAtMost(1f)).toFloat()), size.height, r, r), if (i == v.lastIndex) p.barNow else p.bars) } }
        else { val lo = known.minOrNull() ?: 0.0; val hi = known.maxOrNull() ?: 1.0; val pad = max(hi - lo, 1.0) * 0.05
            clipRect(right = size.width * grown.value.coerceIn(0f, 1f)) { drawPath(gapLine(v, lo - pad, max(hi, lo + 1) + pad, size.width, size.height), if (p.dark) p.dial else across(0x2C70E0, 0x14A0B8), style = Stroke(4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)) } }
    }
    Row { val a: Instant = k.points.first().at; T(if (k.range == "day") hourText(a) else a.local().say("EEE d"), 13, color = p.muted, modifier = Modifier.weight(1f)); T(if (k.range == "day") "Now" else "Today", 13, color = p.muted) }
}
