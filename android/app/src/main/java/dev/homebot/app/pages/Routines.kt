package dev.homebot.app.pages

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.launch

@Composable
fun RoutinesPage() {
    val home = LocalHome.current; val r = home.routines
    if (home.canLoad) Every(10_000, home.link) { home.loadRoutines() }
    Sheet("Routines") {
        if (r == null) Card { if (home.routinesMissing) T("HomeBot did not send its routines. Trying again shortly.", 16, color = pal.muted) else Box(Modifier.fillMaxWidth().height(140.dp), Alignment.Center) { Waiting() } }
        else Cards { TimersCard(r.timers); AutoCard(r) }
    }
}


/** What is set, a box for any timer in plain words, and three quick ways to add "lights off". */
@Composable
private fun TimersCard(timers: List<HomeTimer>) {
    val home = LocalHome.current; val p = pal; val scope = rememberCoroutineScope(); val focus = LocalFocusManager.current
    var words by remember { mutableStateOf("") }; var problem by remember { mutableStateOf<String?>(null) }; var sending by remember { mutableStateOf(false) }
    val soft = SolidColor(if (p.dark) p.track else Color.White)
    fun set() { if (words.isBlank() || sending) return; sending = true; problem = null; scope.launch { problem = home.setTimer(words.trim()); if (problem == null) { words = ""; focus.clearFocus() }; sending = false } }
    Card(fill = p.lights, ink = p.lightsInk, gap = 10.dp) {
        T("Timers", 17, 700)
        Row(Modifier.fillMaxWidth().background(soft, CircleShape).padding(start = 16.dp, end = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Field(words, "Remind me at 6 to call home", Modifier.weight(1f), "Set a timer in words", action = ImeAction.Done, enabled = !LocalFrozen.current, plain = true, go = ::set) { words = it.take(100) }
            if (sending) Box(Modifier.size(44.dp).background(p.selection, CircleShape), Alignment.Center) { Waiting(Color.White, 22.dp) } else RoundButton("plus", "Set the timer", fill = p.selection, enabled = words.isNotBlank()) { set() }
        }
        problem?.let { T(it, 15, 500) }
        if (timers.isEmpty() && !home.routinesUnconfirmed) T("None set", 16, color = p.lightsMuted)
        for (t in timers) key(t.id) { Row(Modifier.fillMaxWidth().background(if (p.dark) p.track else Color.White.copy(alpha = 0.42f), RoundedCornerShape(16.dp)).padding(start = 14.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { T(t.name, 16, 600); T(t.time, 15, color = p.lightsMuted, digits = true) }; RoundButton("xmark", "Cancel ${t.name}", icon = 20) { home.cancelTimer(t) }
        } }
        if (home.lamps.isNotEmpty()) T("Lights off in", 15, color = p.lightsMuted, modifier = Modifier.padding(top = 4.dp))
        if (home.lamps.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for ((m, name) in listOf(15 to "15 min", 30 to "30 min", 60 to "1 hour")) Box(Modifier.weight(1f).tap("Lights off in $name") { home.lightsOff(m) }.height(46.dp).background(soft, RoundedCornerShape(15.dp)), Alignment.Center) { T(name, 15, 600) } }
        val examples = home.layout.timerExamples
        if (examples.isNotEmpty()) T("You can also say", 15, color = p.lightsMuted, modifier = Modifier.padding(top = 4.dp))
        Column { for (e in examples) Box(Modifier.fillMaxWidth().tap(e) { words = e; problem = null }.heightIn(min = 44.dp), Alignment.CenterStart) { T(e, 16) } }
    }
}

@Composable
private fun AutoCard(r: RoutinesReply) {
    val home = LocalHome.current; val p = pal
    Card {
        Row(Modifier.padding(bottom = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { T("Runs by itself", 17, 700); T(if (r.paused) "Paused. Your timers still run." else "Leaves a device alone for 2 hours after you change it", 14, color = p.muted) }
            Pill(if (r.paused) "Resume" else "Pause all") { home.pauseRoutines(!r.paused) }
        }
        Column(Modifier.graphicsLayer { alpha = if (r.paused) 0.55f else 1f }) {
            for (x in r.routines) { Box(Modifier.fillMaxWidth().height(1.dp).background(p.track))
                Row(Modifier.padding(vertical = 13.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(44.dp).background(p.track, RoundedCornerShape(14.dp)), Alignment.Center) { Sym(x.symbol, 23, p.accent) }
                    Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) { T(x.name, 16, 600); T(x.detail, 15); T(x.whenText, 14, color = p.muted); T(x.last, 14, color = p.muted) }
                    BigSwitch(x.on, x.name, p.accent, p.track) { home.switchRoutine(x) }
                } }
        }
    }
}
