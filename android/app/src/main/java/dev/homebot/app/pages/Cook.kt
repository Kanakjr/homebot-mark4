package dev.homebot.app.pages

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import dev.homebot.app.CookAlarm
import android.media.RingtoneManager
import android.os.VibrationEffect
import android.os.VibratorManager
import androidx.activity.compose.BackHandler
import androidx.compose.animation.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlin.math.ceil

fun cookClock(s: Double): String { val n = ceil(s).toInt(); return "${n / 60}:%02d".format(n % 60) }
private val warm = hex(0xFFC04D)

/** Cooking along, on the whole screen. Read from across the kitchen, moved on with a wet knuckle or by voice. */
@Composable
fun CookView() {
    val home = LocalHome.current; val k = home.kitchen; val nav = LocalNav.current; val c = k.state?.cook; val r = k.cooking
    CompositionLocalProvider(LocalPalette provides Palette.Night, LocalInk provides Palette.Night.ink) {
        Backdrop(); if (c == null || r == null) return@CompositionLocalProvider
        BackHandler { k.following = false }
        val now by rememberNow(500); val left = k.left(now); val p = pal; val machine = r.cooker != null && !c.pan; val s = c.now; val last = c.step == c.steps.size - 1
        val day = Palette.Day
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 18.dp, vertical = 8.dp), Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                RoundButton("chevron.down", "Hide", icon = 28, always = true) { k.following = false }
                Column(Modifier.weight(1f).padding(horizontal = 6.dp)) { T(r.title, 16, 700, lines = 1); T(if (c.pan) "Pan version" else if (r.serves == 1) "One plate" else "${r.serves} plates", 14, color = p.muted) }
                T(clockText(java.time.Instant.ofEpochMilli(now)), 22, 700, digits = true)
                RoundButton("xmark", "Stop cooking along", icon = 26) { nav.sheet = { CompositionLocalProvider(LocalPalette provides day) { SheetBody("Stop cooking along?") { T("The cooker itself keeps running.", 16, color = pal.muted); Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Pill("Stop and forget the timers", Modifier.weight(1.6f), fill = SolidColor(hex(0xC93A45)), color = Color.White) { nav.sheet = null; k.cook("stop") }; Pill("Keep going", Modifier.weight(1f)) { nav.sheet = null } } } } } }
            }
            Row(Modifier.semantics { contentDescription = "Step ${c.step + 1} of ${c.steps.size}" }, Arrangement.spacedBy(6.dp)) { for (i in c.steps.indices) Box(Modifier.weight(1f).height(7.dp).background(if (i < c.step) p.ok else if (i == c.step) warm else hex(0xA0B9FF, 0.2f), CircleShape)) }
            AnimatedContent(c.step, Modifier.weight(1f).fillMaxWidth(), { (slideInHorizontally { it / 5 } + fadeIn()) togetherWith fadeOut() }, label = "step") { n ->
                val step = c.steps.getOrNull(n) ?: s; val time = if (n == c.step) left else null
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) { if (machine) WithCooker(r, c, n, step, time) else WithPan(r, c, n, step, time) }
            }
            if (last) k.longer(r)?.let { own -> KitchenButton("It needed $own minutes: use that", "checkmark", Modifier.fillMaxWidth(), Look.Quiet) { k.keep(r, own, true) } }
            val asks = asks(s, left)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                val talk = LocalTalk.current; RoundButton("waveform", "Say it: ${asks.joinToString(", ")}", size = 66.dp, icon = 32, fill = diagonal(0x3F6BFF, 0x9A5CFF)) { talk.begin() }
                if (c.step > 0) KitchenButton("Back", null, Modifier.weight(0.7f), Look.Quiet, 66.dp) { k.cook("back") }
                KitchenButton(if (last) "Done" else if (s.kind == "steam") "Counting now" else if (s.kind == "set") "Started" else "Next", if (last) "checkmark" else "chevron.right", Modifier.weight(1.4f), height = 66.dp) { k.cook(if (last) "finish" else "next") }
            }
        }
    }
}
/** Keeps the countdown true and rings for it on every page, and leaves the ringing to the phone when the app is closed. */
@Composable
fun CookBell() {
    val home = LocalHome.current; val k = home.kitchen; val c = k.state?.cook; val at = LocalContext.current
    LaunchedEffect(c) { if (!home.demo) CookAlarm.set(at.applicationContext, k) }
    LaunchedEffect(home.canLoad) { if (home.canLoad && k.following && k.state?.cook == null) k.load() } // opened from the notification
    if (c == null) return
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) { if (at.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
    if (home.canLoad) Every(3000, k) { k.load() } // a voice may have moved it on
    val now by rememberNow(500)
    LaunchedEffect(now) { k.rings(now)?.let { ring(at, it); if (!k.following) home.say(if (it) "Time is up: ${k.cooking?.title}" else c.now.at?.text ?: c.now.text) } }
}
private fun asks(s: CookStep, left: Double?) = if (left != null) listOf("How long left?", "add 3 minutes", "next") else when (s.kind) { "steam" -> listOf("It’s counting now", "next"); "set" -> listOf("I’ve started it", "read me the setting again"); else -> if (s.minutes == null) listOf("Next", "go back") else listOf("Start the timer", "next") }
/** Loud when the time is up, short when something has to go in. */
private fun ring(c: android.content.Context, done: Boolean) {
    runCatching { RingtoneManager.getRingtone(c, RingtoneManager.getDefaultUri(if (done) RingtoneManager.TYPE_ALARM else RingtoneManager.TYPE_NOTIFICATION))?.apply { play(); if (done) android.os.Handler(c.mainLooper).postDelayed({ stop() }, 6000) } }
    runCatching { c.getSystemService(VibratorManager::class.java).defaultVibrator.vibrate(if (done) VibrationEffect.createWaveform(longArrayOf(0, 500, 250, 500, 250, 500), -1) else VibrationEffect.createOneShot(300, VibrationEffect.DEFAULT_AMPLITUDE)) }
}
private fun tone(s: CookStep) = if (s.kind == "steam") hex(0x9FDCFF) else if (s.kind == "cook") hex(0xFFB36B) else Palette.Night.accent

@Composable
private fun WithCooker(r: Recipe, c: KitchenState.Cook, n: Int, s: CookStep, left: Double?) {
    val k = LocalHome.current.kitchen; val m = r.cooker ?: return; val set = c.steps.indexOfFirst { it.kind == "set" }.coerceAtLeast(0)
    val done = c.steps.take(n + 1).joinToString(" ") { it.text }; val one = "Level 1" in done || "Combi Pan" in done; val two = "Level 2" in done || "Bake Tray" in done
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        if (s.kind == "do" && n > set) Plate(r, 230.dp)
        else if (s.kind == "do" && "Level" !in s.text && "Combi Pan" !in s.text && "Tray" !in s.text) Bench(r, s)
        else CombiView(m, Modifier.widthIn(max = 420.dp).fillMaxWidth(), r.cookMinutes(k), if (s.kind == "steam") "Steam" else if (s.kind == "cook") left?.let(::cookClock) ?: "Auto" else if (s.kind == "set") null else "--:--",
            if (s.kind == "steam") Phase.Steam else if (s.kind == "cook" && left != 0.0) Phase.Cook else Phase.Off, n >= set || one, n >= set || two, n <= set, left == 0.0)
    }
    T("Step ${n + 1} of ${c.steps.size}", 15, 600, pal.muted); T(s.title, 36, 700, tight = -0.02f)
    val under = left?.let(::cookClock) ?: when (s.kind) { "steam" -> "The cooker decides, ${m.steam?.replace("-", " to ") ?: "a few"} min"; "cook" -> "The cooker sets the time"; "set" -> "${s.points.size} things"; else -> null }
    if (under != null) T(under, if (left == null) 20 else 58, 700, if (left == 0.0) hex(0xFF8A6B) else tone(s), digits = true)
    T(if (left == 0.0 && s.kind == "cook") "Time is up. Check it now." else s.text, 20, 500)
    for (x in s.points) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { Box(Modifier.padding(top = 9.dp).size(9.dp).background(tone(s), CircleShape)); T(x, 18, 500) }
    Extra(s, left)
}
/** Its own small timer, or more time. */
@Composable
private fun Extra(s: CookStep, left: Double?) {
    val k = LocalHome.current.kitchen; val m = s.minutes
    if (s.kind == "do" && m != null && left == null) KitchenButton("Start ${m.toInt()} minutes", "timer", look = Look.Quiet, height = 56.dp) { k.cook("timer") }
    else if (left != null || s.title.startsWith("Check")) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { for (x in listOf(1, 3, 5)) KitchenButton("$x min", "plus", Modifier.weight(1f), Look.Quiet) { k.cook("more", x.toDouble()) } }
}
private val plainWords = setOf("small", "large", "thick", "clean", "piece", "pieces", "tbsp", "about", "half")
/** What goes into this step, on the worktop. */
@Composable
private fun Bench(r: Recipe, s: CookStep) {
    val text = s.text.lowercase(); val names = r.ingredients.filter { i -> i.item.split("-").any { it in text } || i.text.lowercase().split(Regex("[^\\p{L}]+")).any { it.length > 3 && it !in plainWords && it in text } }.map { it.item }
    val show = (names.ifEmpty { listOf(r.ingredients[0].item) }.take(3) + listOfNotNull("spice".takeIf { listOf("spice", "chilli", "turmeric", "masala").any { it in text } }, "coriander".takeIf { it in text })).distinct().take(4)
    Row(Modifier.padding(vertical = 14.dp), Arrangement.spacedBy(18.dp)) { for (x in show) FoodIcon(x, if (show.size == 1) 170.dp else if (show.size == 2) 130.dp else if (show.size == 3) 100.dp else 74.dp) }
}
@Composable
private fun WithPan(r: Recipe, c: KitchenState.Cook, n: Int, s: CookStep, left: Double?) {
    val p = pal; Box(Modifier.fillMaxWidth(), Alignment.Center) { if (s.pan == "bench") Bench(r, s) else PanView(r, Modifier.widthIn(max = 420.dp).fillMaxWidth(), true, s.pan != "base") }
    T("Step ${n + 1} of ${c.steps.size}: ${s.title}", 17, 600, p.accent); T(s.text, if (s.text.length < 50) 38 else if (s.text.length < 85) 33 else 28, 700, tight = -0.02f)
    val m = s.minutes
    if (left != null && m != null) { val all = maxOf(m * 60 + c.added * 60, left)
        Box(Modifier.size(132.dp).semantics(true) { contentDescription = if (left == 0.0) "Time is up" else "${cookClock(left)} left" }, Alignment.Center) { Canvas(Modifier.fillMaxSize().padding(6.dp)) { drawCircle(hex(0xA0B9FF, 0.18f), style = Stroke(12.dp.toPx())); drawArc(warm, -90f, (360 * left / all).toFloat(), false, Offset.Zero, Size(size.width, size.height), style = Stroke(12.dp.toPx(), cap = StrokeCap.Round)) }; T(if (left == 0.0) "Now" else cookClock(left), 32, 700, digits = true) } }
    if (m != null) Extra(s, left)
    c.steps.getOrNull(n + 1)?.let { T("Next: ${it.text}", 16, color = p.muted) }
}
