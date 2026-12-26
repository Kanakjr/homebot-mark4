package dev.homebot.app.pages

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalTime
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** A quiet clock. Drifts a little each minute so it never marks the screen. */
@Composable
fun RestView(wake: () -> Unit) {
    val home = LocalHome.current; val now by rememberNow(5000); val at = Instant.ofEpochMilli(now).local()
    fun up() { home.expecting = false; wake() }
    BackHandler(onBack = ::up)
    CompositionLocalProvider(LocalInk provides hex(0xF3F6FF)) {
        Box(Modifier.fillMaxSize().background(diagonal(0x0C1430, 0x070B1C, 0x17132E)).tap("Rest screen. Opens the dashboard", always = true, act = ::up)) {
            val m = at.minute / 60f * 2 * PI.toFloat()
            Column(Modifier.align(Alignment.Center).padding(horizontal = 20.dp).graphicsLayer { translationX = sin(m) * 14.dp.toPx(); translationY = cos(m) * 24.dp.toPx() }, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                T(clockText(at), 112, 700, lines = 1, digits = true, shrink = 0.5f, tight = -0.04f)
                T(at.say("EEEE d MMMM"), 22, 500)
                T(if (home.frozen) home.summary else listOfNotNull(home.summary, home.inside?.let { "$it° inside" }).joinToString(",  "), 17, color = hex(0xA9B8DC), align = TextAlign.Center, modifier = Modifier.padding(top = 6.dp))
            }
            if (home.doorText != "No reading")
                Pill(if (home.expecting) "I’ll welcome you back" else "Welcome me back", Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 34.dp), if (home.expecting) "checkmark" else "door.left.hand.open", SolidColor(Color.White.copy(alpha = if (home.expecting) 0.2f else 0.09f)), always = true) { home.expecting = !home.expecting }
        }
    }
}

/** The first thing on the screen after the door opens: hello, the room as it is, then the dashboard. */
@Composable
fun WelcomeView(done: () -> Unit) {
    val home = LocalHome.current; var step by remember { mutableIntStateOf(0) }; val end by rememberUpdatedState(done)
    LaunchedEffect(Unit) { step = 1; delay(800); step = 2; delay(4000); end() }
    val glow by animateFloatAsState(if (step > 0) 1f else 0f, tween(1100), label = "glow")
    val h = LocalTime.now().hour
    val hello = (if (h < 5) "Welcome back" else if (h < 12) "Good morning" else if (h < 17) "Good afternoon" else "Good evening") + (home.person?.let { ", $it" } ?: "")
    val news = listOfNotNull(home.inside?.let { "It’s $it° inside" }, if (home.lampsOn == 0) null else if (home.lampsOn == 1) (if (home.lamps.size == 1) "the lamp is on" else "one lamp is on") else "the lamps are on").joinToString(" and ")
    BackHandler(onBack = done)
    CompositionLocalProvider(LocalInk provides Color.White) {
        Box(Modifier.fillMaxSize().background(hex(0x0C1430)).tap(always = true, act = done)) {
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = glow }.background(diagonal(0xFFC98A, 0xF58A78, 0x7A5CFF)))
            Column(Modifier.align(Alignment.CenterStart).padding(30.dp), Arrangement.spacedBy(14.dp)) {
                Rise(step > 0) { T(hello, 52, 700, tight = -0.03f) }
                Rise(step > 1) { if (news.isNotEmpty()) T(news.capital() + ".", 22, 500) }
            }
        }
    }
}
@Composable
private fun Rise(on: Boolean, content: @Composable () -> Unit) {
    val v = animateFloatAsState(if (on) 1f else 0f, tween(900, easing = FastOutSlowInEasing), label = "rise")
    Box(Modifier.graphicsLayer { alpha = v.value; translationY = (1 - v.value) * 26.dp.toPx() }) { content() }
}
