package dev.homebot.app.pages

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay

@Composable
fun HomePage() {
    val home = LocalHome.current; val nav = LocalNav.current
    AskForHome()
    Sheet(null) {
        if (!home.frozen) { // the offline message takes this place
            AskField()
            AnswerBubble()
            if (home.needs.isNotEmpty()) NeedsChip { nav.go(Page.Today) }
        }
        Cards {
            RoomPicture(Modifier.aspectRatio(1.22f))
            val has = home.layout
            if (has.lamps.isNotEmpty()) LightsCard { nav.go(Page.Lights) }
            if (has.has("printer") && home.printer.isPrinting) PrintCard { nav.go(Page.Printer) }
            if (has.purifier != null) AirCard { nav.go(Page.Air) }
            if (has.plugs.isNotEmpty()) PowerCard { nav.go(Page.Power) }
            has.roomCamera?.let { CameraCard(it) { nav.go(Page.Camera) } }
            if (has.has("music")) MusicCard { nav.go(Page.Music) }
        }
    }
}

@Composable
fun AskField() {
    val home = LocalHome.current; val talk = LocalTalk.current; val p = pal; val focus = LocalFocusManager.current; var text by remember { mutableStateOf("") }; val quiet = text.isBlank()
    fun send() { focus.clearFocus(); if (!quiet) { home.ask(text); text = "" } }
    Row(Modifier.fillMaxWidth().lift(CircleShape, p).background(p.card, CircleShape).padding(start = 18.dp, end = 4.dp), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) {
        Sym("bubble.left", 20)
        Field(text, "Ask HomeBot", Modifier.weight(1f), "Ask HomeBot, like ${home.layout.example.lowercase()}", action = ImeAction.Send, plain = true, go = ::send) { text = it }
        // Empty, the button starts a talk; with words in the box it sends them.
        Box(Modifier.tap(if (quiet) "Talk to HomeBot" else "Send", enabled = !home.asking) { if (quiet) { focus.clearFocus(); talk.begin() } else send() }.size(44.dp).background(p.selection, CircleShape), Alignment.Center) {
            if (home.asking) Waiting(Color.White, 22.dp) else AnimatedContent(quiet, transitionSpec = { (scaleIn() + fadeIn()) togetherWith (scaleOut() + fadeOut()) }, label = "ask") { Sym(if (it) "waveform" else "arrow.right", 23, Color.White) }
        }
    }
}

@Composable
fun AnswerBubble() {
    val home = LocalHome.current; val p = pal; val a = home.answer; var last by remember { mutableStateOf("") }; if (a != null) last = a
    LaunchedEffect(a) { if (a != null) { delay((a.length * 1000L / 12).coerceAtLeast(10_000)); home.clearAnswer() } } // long enough to read
    AnimatedVisibility(a != null, enter = fadeIn() + expandVertically(spring(0.85f, 400f)), exit = fadeOut() + shrinkVertically()) {
        Row(Modifier.fillMaxWidth().lift(RoundedCornerShape(22.dp), p).background(p.card, RoundedCornerShape(22.dp)).padding(start = 18.dp, end = 4.dp, top = 6.dp, bottom = 6.dp)) {
            Column(Modifier.weight(1f).padding(vertical = 8.dp), Arrangement.spacedBy(4.dp)) {
                SelectionContainer { T(last.replace("(Gemini)", "").trim(), 16) }
                if (last.endsWith("(Gemini)")) T("Answered by Gemini", 13, color = p.muted)
            }
            RoundButton("xmark", "Close the answer", icon = 20) { home.clearAnswer() }
        }
    }
}

@Composable
fun NeedsChip(open: () -> Unit) {
    val home = LocalHome.current; val d = pal.dark; val n = home.needs; val c = hex(if (d) 0xFFDFA8 else 0x7A3200)
    if (n.isEmpty()) return
    Row(Modifier.fillMaxWidth().tap("What needs you", always = true, act = open).heightIn(min = 48.dp).background(hex(if (d) 0x4A2F12 else 0xFFEFD6), CircleShape).padding(horizontal = 17.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
        Sym(if (n.size == 1) n[0].symbol else "exclamationmark.circle.fill", 21, c); T(if (n.size == 1) n[0].title else "${n.size} things need you", 15, 700, c, Modifier.weight(1f), lines = 1); Sym("chevron.right", 20, c)
    }
}

@Composable
fun AirDial(size: Dp = 118.dp) {
    val home = LocalHome.current; val p = pal; val a = home.purifier; val hum = a?.number("humidity"); val t = a?.number("temperature")
    val v = animateFloatAsState(((hum ?: 0.0) / 100).toFloat(), tween(600), label = "dial")
    Box(Modifier.size(size).semantics(true) {}, Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val w = this.size.width * 0.085f; val s = Stroke(w, cap = StrokeCap.Round); val o = Offset(w / 2, w / 2); val z = Size(this.size.width - w, this.size.height - w)
            drawArc(if (p.dark) p.track else hex(0xFFFFFF, 0.28f), 135f, 270f, false, o, z, style = s)
            if (hum != null) drawArc(p.dial, 135f, 270f * v.value, false, o, z, style = s)
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) { T(t?.let { "${it.whole()}°" } ?: "–", size.value * 0.29f, 700, lines = 1); T(hum?.let { "${it.whole()}% humid" } ?: "No reading", maxOf(13f, size.value * 0.115f), lines = 1) }
    }
}

/** Fine dust in µg/m³, in the bands Indian air quality reports use. */
fun dustWord(v: Double): Pair<String, String> = if (v <= 30) "low" to "Clean" else if (v <= 60) "fair" to "Fair" else if (v <= 90) "high" to "Dusty" else "very high" to "Poor"
fun filterText(h: HomeStore) = if (h.filterNeedsReplacing) "Replace" else h.purifier?.number("filter_life_remaining")?.let { "${it.toInt()}% left" } ?: "No reading"

@Composable
fun AirModes() {
    val home = LocalHome.current; val p = pal
    // HomeBot can report a speed set by hand on the purifier, but cannot choose it.
    val options = listOf("auto" to "Auto", "silent" to "Silent", "favorite" to "Favorite") + if (home.airMode == "fan") listOf("fan" to "Manual") else emptyList()
    CompositionLocalProvider(LocalFrozen provides (LocalFrozen.current || home.purifier?.isAvailable != true)) { Segments(options, if (home.purifier?.on == true) home.airMode else null, track = p.airTrack, ink = p.airInk) { if (it != "fan") home.setAir(it) } }
}

@Composable
fun AirFact(name: String, value: String, warn: Boolean = false, size: Int = 18, modifier: Modifier = Modifier) = Column(modifier.semantics(true) {}, Arrangement.spacedBy(1.dp)) { T(name, 14, color = pal.airMuted); T(value, size, 700, if (warn && pal.dark) pal.warn else pal.airInk, lines = 1, shrink = 0.7f) }

@Composable
fun AirCard(open: (() -> Unit)? = null) {
    val home = LocalHome.current; val p = pal; val dust = home.purifier?.number("pm25")
    Card(fill = p.air, ink = p.airInk, gap = 12.dp) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { CardTitle("Air", open); dust?.let { T(dustWord(it).second, 15, 700, if (p.dark) (if (it <= 60) p.ok else p.warn) else Color.White) } }
        Row(horizontalArrangement = Arrangement.spacedBy(22.dp), verticalAlignment = Alignment.CenterVertically) {
            AirDial()
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { AirFact("Fine dust", dust?.let { "${it.whole()} ${dustWord(it).first}" } ?: "No reading", size = 20); AirFact("Filter", filterText(home), home.filterNeedsReplacing, 20) }
        }
        AirModes()
    }
}

@Composable
fun PowerCard(open: (() -> Unit)? = null) {
    val home = LocalHome.current; val p = pal; var share by remember { mutableStateOf<Float?>(null) }; val bars = home.power; val at = share?.let { (it * bars.size).toInt().coerceIn(0, maxOf(0, bars.size - 1)) }; val k = at?.let(bars::getOrNull)
    Card {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { CardTitle(if (open == null) home.layout.plugNames else "Power", open); T(k?.let { "${hourText(it.start)}, ${it.watts?.let { w -> "${w.whole()} W" } ?: "no reading"}" } ?: if (home.demo) "Sample history" else "Last 24 hours", 14, color = p.muted, digits = true) }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            T(home.totalWatts?.let { "${it.whole()}" } ?: "–", 40, 700, digits = true, tight = -0.03f, modifier = Modifier.alignByBaseline()); T(" W", 15, color = p.muted, modifier = Modifier.alignByBaseline()); Spacer(Modifier.weight(1f))
            Column(Modifier.width(IntrinsicSize.Max), Arrangement.spacedBy(3.dp)) { home.layout.plugs.take(3).forEach { Plug(it) } }
        }
        if (bars.isEmpty()) Box(Modifier.fillMaxWidth().height(110.dp), Alignment.Center) { T("No history yet", 15, color = p.muted) }
        else Canvas(Modifier.padding(top = 10.dp).fillMaxWidth().height(110.dp).scrub { share = it }.semantics { contentDescription = "Power in the last 24 hours" }) {
            val most = maxOf(bars.mapNotNull { it.watts }.maxOrNull() ?: 1.0, 1.0); val slot = size.width / bars.size; val w = slot * 0.7f
            bars.forEachIndexed { i, b -> b.watts?.let { drawPath(bar(i * slot + (slot - w) / 2, w, maxOf(3.dp.toPx(), (size.height * it / most).toFloat()), size.height, 4.dp.toPx()), if (i == bars.lastIndex) p.barNow else p.bars, if (at == null || at == i) 1f else 0.4f) } }
        }
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), Arrangement.SpaceBetween) { T("24 hours ago", 13, color = p.muted); T("Now", 13, color = p.muted) }
    }
}
@Composable
private fun Plug(x: HomeLayout.Plug) = Row(Modifier.fillMaxWidth().semantics(true) { if (x.locked) contentDescription = "Locked on" }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    val home = LocalHome.current; if (x.locked) Sym("lock", 15, pal.muted); T(x.name, 14, color = pal.muted); Spacer(Modifier.weight(1f).widthIn(min = 8.dp)); T(home.watts(x.entity)?.let { "${it.whole()} W" } ?: "–", 14, 600, digits = true)
}

@Composable
fun MusicCard(open: () -> Unit) {
    val home = LocalHome.current; val p = pal; val m = home.player
    Row(Modifier.fillMaxWidth().card(p.card, 14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Row(Modifier.weight(1f).tap("Music, ${m?.title ?: "nothing playing"}", always = true, act = open), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Artwork(m?.art, Modifier.size(50.dp).clip(RoundedCornerShape(13.dp)))
            Column(Modifier.weight(1f)) { T(m?.title ?: "Nothing playing", 16, 600, lines = 1); T(m?.let { it.artist.ifEmpty { it.speaker } } ?: "Choose a speaker", 14, color = p.muted, lines = 1) }
        }
        if (m != null) PlayButton(46.dp)
    }
}
@Composable
fun PlayButton(size: Dp, modifier: Modifier = Modifier, fill: Brush = pal.selection, color: Color = Color.White) {
    val home = LocalHome.current; val on = home.player?.playing == true
    Box(modifier.tap(if (on) "Pause" else "Play") { home.playPause() }.size(size).background(fill, CircleShape), Alignment.Center) { AnimatedContent(on, transitionSpec = { (scaleIn() + fadeIn()) togetherWith (scaleOut() + fadeOut()) }, label = "play") { Sym(if (it) "pause.fill" else "play.fill", size.value * 0.55f, color) } }
}
@Composable
fun PrintCard(open: () -> Unit) {
    val r = LocalHome.current.printer
    Column(Modifier.fillMaxWidth().tap("Printer, ${r.percent}%", always = true, act = open).card(pal.card, 16.dp), Arrangement.spacedBy(9.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { T(if (r.isPaused) "Print paused" else "Printing", 16, 600, modifier = Modifier.weight(1f)); T("${r.percent}%", 15, 700, digits = true); T(r.timeLeft, 15, color = pal.muted, digits = true) }
        Meter(r.percent / 100f, printGreen, height = 9.dp)
    }
}
