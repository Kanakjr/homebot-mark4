package dev.homebot.app.pages

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.drawWithContent
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.BackHandler
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.talk.Talk
import dev.homebot.app.talk.TalkView
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException

val LocalTalk = staticCompositionLocalOf<Talk> { error("no talk") }

@Composable
fun Root(nav: Nav, talk: Talk) {
    val home = LocalHome.current
    CompositionLocalProvider(LocalNav provides nav, LocalTalk provides talk) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            Backdrop()
            if (home.link == HomeStore.Link.Setup || (home.link == HomeStore.Link.BadKey && home.entities.isEmpty)) { SetupView(); return@BoxWithConstraints }
            if (home.known == null) { Box(Modifier.fillMaxSize(), Alignment.Center) { if (home.frozen) T("HomeBot is offline", 17, 600) else Column(Modifier, Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) { Waiting(); T("Connecting…", 17, 600) } }; return@BoxWithConstraints }
            // A page this home has nothing for gives way to Home.
            LaunchedEffect(nav.page, home.known) { if (nav.page !in home.layout.pages) nav.jump(Page.Home) }
            LaunchedEffect(Unit) { home.showing() }
            val wide = maxWidth > 840.dp && maxHeight > 560.dp; val side = maxWidth > maxHeight && !wide
            val quiet = !nav.resting && !talk.open // nothing runs behind the rest screen, least of all a camera
            Row(Modifier.fillMaxSize()) {
                if (wide) Sidebar() else if (side) SideBar()
                Box(Modifier.weight(1f).fillMaxHeight()) { if (quiet) Pages(nav, bottom = if (wide || side) 20.dp else 104.dp) }
            }
            if (!wide && !side) BottomBar(Modifier.align(Alignment.BottomCenter))
            Popup(nav.all, { nav.all = false }) { AllPages() }
            Popup(home.cinema.open != null && quiet, { home.cinema.show(null) }) { Held(home.cinema.open) { FilmSheet(it) } }
            Popup(nav.sheet != null, { nav.sheet = null }) { Held(nav.sheet) { it() } }
            val cooking = home.kitchen.following && home.kitchen.state?.cook != null && quiet
            Over(cooking) { CookView() }
            Over(talk.open) { TalkView(talk) }
            Over(nav.resting) { RestView { nav.resting = false } }
            Over(nav.welcoming, 700) { WelcomeView { nav.welcoming = false } }
            Toasts(Modifier.align(Alignment.TopCenter))
            CookBell()
            BarIcons(light = pal.dark || cooking || talk.open || nav.resting || nav.welcoming)
        }
    }
    LaunchedEffect(home.arrived) { if (home.arrived != null) { nav.jump(Page.Home); nav.welcoming = true; nav.resting = false } }
    // A recipe that was started by voice opens when the talk ends.
    var talked by remember { mutableStateOf(false) }
    LaunchedEffect(talk.open) { if (talk.open) talked = true else if (talked) { talked = false; val k = home.kitchen; val was = k.state?.cook?.recipe; k.load(); val now = k.state?.cook?.recipe; if (now != null && now != was) k.following = true } }
    // How long until the new page has something real on it.
    LaunchedEffect(nav.page) { repeat(600) { if (!Speed.waiting(Speed.Wait.Page)) return@LaunchedEffect; if (home.has(nav.page)) { Speed.done(Speed.Wait.Page); return@LaunchedEffect }; delay(16) } }
    KeepAwake((home.kitchen.following && home.kitchen.state?.cook != null) || talk.open || nav.resting)
}

/** The screen stays on while cooking, talking or resting on the clock. */
@Composable
private fun KeepAwake(on: Boolean) {
    val w = (LocalContext.current as? android.app.Activity)?.window ?: return
    DisposableEffect(on) { val f = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON; if (on) w.addFlags(f); onDispose { w.clearFlags(f) } }
}

/** The clock and battery at the top are white over anything dark. */
@Composable
private fun BarIcons(light: Boolean) {
    val w = (LocalContext.current as? android.app.Activity)?.window ?: return
    LaunchedEffect(light, pal.dark) { androidx.core.view.WindowInsetsControllerCompat(w, w.decorView).run { isAppearanceLightStatusBars = !light; isAppearanceLightNavigationBars = !light } }
}

@Composable
private fun Over(on: Boolean, ms: Int = 350, content: @Composable () -> Unit) = AnimatedVisibility(on, Modifier.fillMaxSize(), fadeIn(tween(ms)), fadeOut(tween(ms))) {
    Box(Modifier.fillMaxSize().clickable(null, null) {}) { content() } // what lies under it cannot be touched
}

@Composable
private fun Pages(nav: Nav, bottom: Dp) {
    val back = remember { Animatable(0f) }
    PredictiveBackHandler(nav.page != Page.Home && !nav.all) { e ->
        try { e.collect { back.snapTo(it.progress) }; nav.go(Page.Home); back.snapTo(0f) } catch (x: CancellationException) { back.animateTo(0f); throw x }
    }
    AnimatedContent(nav.page, Modifier.fillMaxSize().graphicsLayer { val v = back.value; scaleX = 1 - 0.08f * v; scaleY = 1 - 0.08f * v; alpha = 1 - 0.35f * v },
        { (fadeIn(tween(200, 40)) + slideInVertically(spring(1f, 500f)) { it / 40 }) togetherWith fadeOut(tween(90)) }, label = "page") { page ->
        CompositionLocalProvider(LocalBottom provides bottom) {
            when (page) {
                Page.Home -> HomePage(); Page.Today -> TodayPage(); Page.Kitchen -> KitchenPage(); Page.Lights -> LightsPage(); Page.Routines -> RoutinesPage(); Page.Air -> AirPage(); Page.Power -> PowerPage()
                Page.Monitor -> MonitorPage(); Page.Camera -> CameraPage(); Page.Music -> MusicPage(); Page.Cinema -> CinemaPage(); Page.Printer -> PrinterPage(); Page.System -> SystemPage()
            }
        }
    }
}
/** How much room the bar at the bottom takes. */
val LocalBottom = compositionLocalOf { 104.dp }

/** A page that scrolls: its name, then its cards. Readings that are not live are greyed and cannot be changed, but can be read. */
@Composable
fun Sheet(title: String?, modifier: Modifier = Modifier, freeze: Boolean = true, beside: (@Composable RowScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val home = LocalHome.current; val frozen = home.frozen && freeze; val at = rememberScrollState(); val dark = pal.dark
    // The clock stays readable when cards pass under it.
    val left = if (dark) hex(0x101B3C) else hex(0xF1F0FA); val right = if (dark) hex(0x0F1937) else hex(0xFCE5DC); val bar = WindowInsets.statusBars
    Column(modifier.drawWithContent { drawContent(); val h = bar.getTop(this) * 1.3f; val a = (at.value / 24.dp.toPx()).coerceIn(0f, 1f)
        if (a > 0 && h > 0) { val side = Brush.horizontalGradient(listOf(left, right)); val n = 14; for (i in 0 until n) { val f = i / (n - 1f); drawRect(side, Offset(0f, h * i / n), Size(size.width, h / n + 0.5f), alpha = a * 0.94f * (1 - f * f * f)) } } }
        .fillMaxSize().verticalScroll(at).statusBarsPadding().displaySides().padding(horizontal = 16.dp).padding(top = 6.dp).widthIn(max = 1100.dp).imePadding(), Arrangement.spacedBy(14.dp)) {
        if (title != null) Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            T(title, 32, 700, modifier = Modifier.weight(1f).semantics { heading() }, lines = 1, shrink = 0.7f, tight = -0.02f); beside?.invoke(this)
        }
        if (home.frozen) OfflineBanner()
        CompositionLocalProvider(LocalFrozen provides frozen) { Column(Modifier.graphicsLayer { alpha = if (frozen) 0.6f else 1f; colorFilter = if (frozen) grey else null }, Arrangement.spacedBy(14.dp), content = content) }
        Spacer(Modifier.height(LocalBottom.current - 14.dp).navigationBarsPadding())
    }
}
private val grey = androidx.compose.ui.graphics.ColorFilter.colorMatrix(androidx.compose.ui.graphics.ColorMatrix().apply { setToSaturation(0.15f) })
@Composable fun Modifier.displaySides() = windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))

/** Pages with a word beside them, for the menus. */
@Composable
private fun value(p: Page): String? {
    val home = LocalHome.current
    if (home.frozen) return null
    return when (p) {
        Page.Home, Page.Camera, Page.Cinema -> null // Cinema is only asked while its page is open
        Page.Kitchen -> { val now by rememberNow(5000, home.kitchen.state?.cook != null); home.kitchen.word(now) }
        Page.Routines -> if (home.routines?.paused == true) "Paused" else null
        Page.Today -> home.needs.size.takeIf { it > 0 }?.let { "$it to do" }
        Page.Music -> if (home.player?.playing == true) "Playing" else null
        Page.Printer -> home.printer.let { if (it.isPrinting) "${it.percent}%" else home.printerText }
        Page.Lights -> "${home.lampsOn} on"
        Page.Air -> home.inside?.let { "$it°" }
        Page.Power -> home.totalWatts?.let { "${it.whole()} W" }
        Page.Monitor -> home.monitorText
        Page.System -> home.checkWord
    }
}

/** Home, two pages and the talk button. Music is mostly run from Spotify itself, so Cinema has its place. */
private fun bar(h: HomeLayout): List<Page?> = (listOf(Page.Lights, Page.Cinema, Page.Kitchen, Page.Routines).filter { it in h.pages }).let { listOf(Page.Home, it[0], null, it[1]) }
@Composable
private fun BarItem(symbol: String, name: String, on: Boolean, modifier: Modifier = Modifier, act: () -> Unit) {
    val p = pal; val v by animateFloatAsState(if (on) 1f else 0f, spring(0.8f, 500f), label = "bar")
    Column(modifier.tap(name, on, always = true, role = Role.Tab, act = act).heightIn(min = 56.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Box(Modifier.size(52.dp, 30.dp).graphicsLayer { alpha = 1f }.background(if (v > 0.01f) p.accent.copy(alpha = 0.14f * v) else Color.Transparent, CircleShape), Alignment.Center) { Sym(if (on && "$symbol.fill" in symbols) "$symbol.fill" else symbol, 24, if (on) p.accent else p.ink) }
        T(name, 12, if (on) 700 else 500, if (on) p.accent else p.muted, lines = 1)
    }
}
@Composable
private fun TalkButton(modifier: Modifier = Modifier) {
    val home = LocalHome.current; val talk = LocalTalk.current; val p = pal
    Box(modifier.tap("Talk to HomeBot", enabled = !home.frozen) { talk.begin() }.size(58.dp).graphicsLayer { alpha = if (home.frozen) 0.4f else 1f }.lift(CircleShape, p, 14.dp, 6.dp, 0.3f).background(p.selection, CircleShape), Alignment.Center) { Sym("waveform", 28, Color.White) }
}
@Composable
private fun BottomBar(modifier: Modifier) {
    val nav = LocalNav.current; val p = pal; val s = RoundedCornerShape(30.dp); val barPages = bar(LocalHome.current.layout)
    Box(modifier.fillMaxWidth().background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(p.ground.copy(alpha = 0f), p.ground.copy(alpha = 0.92f)))).navigationBarsPadding().padding(horizontal = 16.dp).padding(top = 22.dp, bottom = 8.dp)) {
        Row(Modifier.widthIn(max = 520.dp).align(Alignment.Center).fillMaxWidth().lift(s, p, 24.dp, 8.dp, 0.18f).background(p.raised, s).then(if (p.dark) Modifier.border(1.dp, Color.White.copy(alpha = 0.08f), s) else Modifier).padding(horizontal = 6.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            for (i in barPages) Box(Modifier.weight(1f), Alignment.Center) { if (i == null) TalkButton() else BarItem(i.symbol, i.title, nav.page == i && !nav.all) { nav.go(i) } }
            Box(Modifier.weight(1f), Alignment.Center) { BarItem("square.grid.2x2", "All", nav.all || nav.page !in barPages) { nav.all = !nav.all } }
        }
    }
}
/** The same five, down the side of a phone held sideways. */
@Composable
private fun SideBar() {
    val nav = LocalNav.current; val barPages = bar(LocalHome.current.layout)
    Column(Modifier.fillMaxHeight().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Left + WindowInsetsSides.Vertical)).padding(start = 8.dp).width(76.dp).verticalScroll(rememberScrollState()), Arrangement.SpaceEvenly, Alignment.CenterHorizontally) {
        for (i in barPages) if (i == null) TalkButton(Modifier.padding(vertical = 6.dp)) else BarItem(i.symbol, i.title, nav.page == i && !nav.all) { nav.go(i) }
        BarItem("square.grid.2x2", "All", nav.all || nav.page !in barPages) { nav.all = !nav.all }
    }
}

/** Every page, as on the iPad, for a tablet or an unfolded phone. */
@Composable
private fun Sidebar() {
    val home = LocalHome.current; val nav = LocalNav.current; val talk = LocalTalk.current; val p = pal; val now by rememberNow(5000)
    Column(Modifier.fillMaxHeight().width(230.dp).safeDrawingPadding().padding(16.dp).verticalScroll(rememberScrollState())) {
        Column(Modifier.padding(start = 8.dp, bottom = 14.dp), Arrangement.spacedBy(2.dp)) {
            T(clockText(java.time.Instant.ofEpochMilli(now)), 44, 700, digits = true, tight = -0.03f); T(java.time.LocalDate.now().say("EEEE d MMMM"), 14, 600); T(home.summary, 14, color = p.muted)
        }
        for (i in home.layout.pages) MenuRow(i.symbol, i.title, value(i), nav.page == i) { nav.go(i) }
        Spacer(Modifier.height(12.dp))
        MenuRow("waveform", "Talk", null, false, !home.frozen) { talk.begin() }
        MenuRow("clock", "Rest screen", null, false) { nav.resting = true }
        Segments(listOf("light" to "Light", "dark" to "Dark", "auto" to "Auto"), nav.theme, Modifier.padding(top = 6.dp), always = true) { nav.pick(it) }
    }
}
@Composable
private fun MenuRow(symbol: String, name: String, value: String?, on: Boolean, enabled: Boolean = true, act: () -> Unit) {
    val p = pal; val s = RoundedCornerShape(15.dp)
    Row(Modifier.fillMaxWidth().tap(listOfNotNull(name, value).joinToString(", "), on, enabled, true, act = act).heightIn(min = 44.dp).then(if (on) Modifier.lift(s, p, 10.dp, 4.dp).background(p.nav, s) else Modifier).padding(horizontal = 13.dp).graphicsLayer { alpha = if (enabled) 1f else 0.4f }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Sym(symbol, 22, if (on) p.accent else p.ink); T(name, 15, 500, modifier = Modifier.weight(1f), lines = 1); value?.let { T(it, 15, color = p.muted, lines = 1, digits = true) }
    }
}

/** Every page in one place, each with its reading. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AllPages() {
    val home = LocalHome.current; val nav = LocalNav.current; val p = pal
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp).padding(bottom = 18.dp), Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { T("All pages", 24, 700); T(home.summary, 14, color = p.muted) }
            RoundButton("xmark", "Close", always = true) { nav.all = false }
        }
        BoxWithConstraints {
            val n = if (maxWidth > 560.dp) 5 else 3; val list = home.layout.pages + null // the last one is the rest screen
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (row in list.chunked(n)) Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(10.dp)) { for (i in row) if (i != null) Tile(i.symbol, i.title, value(i), nav.page == i, Modifier.weight(1f).fillMaxHeight()) { nav.go(i) }
                    else Tile("clock", "Rest screen", null, false, Modifier.weight(n - row.size + 1f).fillMaxHeight()) { nav.all = false; nav.resting = true } }
            }
        }
        Segments(listOf("light" to "Light", "dark" to "Dark", "auto" to "Auto"), nav.theme, always = true) { nav.pick(it) }
        if (home.demo) Pill("Leave the sample home", Modifier.fillMaxWidth(), "house", always = true) { nav.all = false; nav.jump(Page.Home); home.leaveDemo() }
    }
}
@Composable
private fun Tile(symbol: String, name: String, value: String?, on: Boolean, modifier: Modifier, act: () -> Unit) {
    val p = pal; val s = RoundedCornerShape(20.dp)
    CompositionLocalProvider(LocalInk provides if (on) Color.White else p.ink) {
        Column(modifier.tap(listOfNotNull(name, value).joinToString(", "), on, always = true, act = act).then(if (on) Modifier.background(p.selection, s) else Modifier.background(p.track, s)).heightIn(min = 88.dp).padding(13.dp), Arrangement.SpaceBetween) {
            Sym(symbol, 24, if (on) Color.White else p.accent)
            Column { T(name, 15, 600, lines = 1, shrink = 0.8f); T(value ?: " ", 13, color = if (on) Color.White.copy(alpha = 0.9f) else p.muted, lines = 1, digits = true, shrink = 0.8f) }
        }
    }
}

/** Keeps showing the last thing while its sheet slides away. */
@Composable
private fun <V : Any> Held(v: V?, content: @Composable (V) -> Unit) { val last = remember { arrayOfNulls<Any>(1) }; if (v != null) last[0] = v; @Suppress("UNCHECKED_CAST") (last[0] as V?)?.let { content(it) } }

/** A sheet from the bottom that follows the finger down and the back gesture away. */
@Composable
fun Popup(open: Boolean, close: () -> Unit, content: @Composable () -> Unit) {
    val p = pal; val y = remember { Animatable(1f) }; var there by remember { mutableStateOf(false) }; val back = remember { Animatable(0f) }
    LaunchedEffect(open) { if (open) { there = true; back.snapTo(0f); y.animateTo(0f, spring(0.86f, 380f)) } else { y.animateTo(1f, tween(200, easing = FastOutLinearInEasing)); there = false } }
    if (!there && !open) return
    PredictiveBackHandler(open) { e -> try { e.collect { back.snapTo(it.progress) }; close() } catch (x: CancellationException) { back.animateTo(0f); throw x } }
    var tall by remember { mutableFloatStateOf(1f) }; val scope = rememberCoroutineScope(); var drag by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(open) { drag = 0f }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = (1 - y.value).coerceIn(0f, 1f) }.background(Color(0x8A0A1024)).clickable(null, null, onClick = close).semantics { contentDescription = "Close" })
        val s = RoundedCornerShape(topStart = 32.dp, topEnd = 32.dp)
        Column(Modifier.align(Alignment.BottomCenter).widthIn(max = 720.dp).fillMaxWidth().statusBarsPadding().padding(top = 24.dp).graphicsLayer { tall = size.height; translationY = y.value.coerceAtLeast(0f) * size.height + drag + back.value * 60.dp.toPx(); val k = 1 - 0.05f * back.value; scaleX = k; scaleY = k }
            .background(p.raised, s).clickable(null, null) {}.navigationBarsPadding().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.fillMaxWidth().height(26.dp).draggableDown({ drag = maxOf(0f, drag + it) }) { v -> if (drag > tall * 0.25f || v > 1200) close() else scope.launch { animate(drag, 0f, animationSpec = spring(0.8f, 500f)) { x, _ -> drag = x } } }, Alignment.Center) { Box(Modifier.size(40.dp, 5.dp).background(p.muted.copy(alpha = 0.35f), CircleShape)) }
            content()
        }
    }
}
@Composable
private fun Modifier.draggableDown(move: (Float) -> Unit, end: (Float) -> Unit) = draggable(rememberDraggableState(move), Orientation.Vertical, onDragStopped = { end(it) })

@Composable
fun OfflineBanner() {
    val home = LocalHome.current; val bad = home.link == HomeStore.Link.BadKey
    CompositionLocalProvider(LocalInk provides hex(0x371700)) {
        Column(Modifier.fillMaxWidth().background(across(0xFFC46B, 0xFF9A5C), RoundedCornerShape(22.dp)).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(13.dp)) {
                Sym(if (bad) "key.slash" else "wifi.exclamationmark", 26)
                Column(Modifier.weight(1f)) {
                    T(if (bad) "HomeBot didn’t accept the key" else "HomeBot isn’t answering", 17, 700)
                    val at = home.lastSeen?.let { java.time.Instant.ofEpochMilli(it) }
                    T((at?.let { "These are the readings from ${if (dayName(it) == "Today") "" else dayName(it, true) + ", "}${clockText(it)}. " } ?: "") + "Your lamps stay as they are.", 14)
                }
            }
            Pill(if (bad) "Enter a new key" else "Try again", Modifier.fillMaxWidth(), fill = androidx.compose.ui.graphics.SolidColor(Color.White), color = hex(0x7A2E00), always = true) { if (bad) home.forget() else home.tryAgain() }
        }
    }
}

@Composable
private fun Toasts(modifier: Modifier) {
    val home = LocalHome.current
    AnimatedContent(home.toast, modifier.statusBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp), { (slideInVertically(spring(0.8f, 400f)) { -it * 2 } + fadeIn()) togetherWith (slideOutVertically { -it * 2 } + fadeOut()) using null }, Alignment.TopCenter, contentKey = { it?.id }, label = "toast") { t ->
        if (t == null) Spacer(Modifier.size(0.dp)) else Row(Modifier.lift(CircleShape, Palette.Day, 24.dp, 8.dp, 0.35f).background(Color.White, RoundedCornerShape(26.dp)).padding(horizontal = 20.dp).heightIn(min = 52.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            T(t.text, 15, 700, hex(0x14213F), Modifier.weight(1f, false).padding(vertical = 8.dp))
            if (t.undo) Box(Modifier.tap("Undo") { home.undo() }.heightIn(min = 44.dp).padding(horizontal = 6.dp), Alignment.Center) { T("Undo", 15, 700, hex(0x4A3FE0)) }
        }
    }
}
