package dev.homebot.app.pages

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*

@Composable
fun MonitorPage() {
    val m = LocalHome.current.monitor
    Sheet("Monitor") {
        if (m == null) Card { T("The monitor isn’t answering. Check that it has power and is connected to the Mac.", 16, color = pal.muted) }
        else Cards { Card(pad = 24.dp) { MonitorPicture(m) }; MonitorControls(m) }
    }
}

/** The monitor as it is now: what it shows, and how bright. */
@Composable
private fun MonitorPicture(m: Monitor) = Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.fillMaxWidth().aspectRatio(16 / 9f).background(hex(0x10141F), RoundedCornerShape(22.dp)).padding(8.dp).clip(RoundedCornerShape(14.dp)).background(if (!m.on) diagonal(0x20263A, 0x141828) else if (m.showsXbox) diagonal(0x2FBF71, 0x0E6B4B) else diagonal(0x4E8BFF, 0x7A5CFF))
        .background(Color.Black.copy(alpha = if (m.on) 0.5f * (1 - m.brightness / 100f) else 0f)), Alignment.Center) {
        val c = Color.White.copy(alpha = if (m.on) 1f else 0.55f)
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) { Sym(if (!m.on) "power" else if (m.showsXbox) "gamecontroller.fill" else if (m.showsMac) "desktopcomputer" else "display", 52, c); T(if (m.on) m.source else "Off", 22, 700, c) }
    }
    Box(Modifier.size(64.dp, 26.dp).background(hex(0x8A93A8))); Box(Modifier.size(160.dp, 10.dp).background(hex(0x9AA3B8), CircleShape))
}

@Composable
fun MonitorControls(m: Monitor) {
    val home = LocalHome.current; val p = pal
    Card(gap = 20.dp, pad = 20.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) { Column(Modifier.weight(1f)) { T("Monitor", 18, 700); T(if (m.on) "On" else "Off", 15, color = p.muted) }; BigSwitch(m.on, "Monitor", p.accent, p.track) { home.setMonitorOn(!m.on) } }
        CompositionLocalProvider(LocalFrozen provides (LocalFrozen.current || !m.on)) {
            Column(Modifier.graphicsLayer { alpha = if (m.on) 1f else 0.4f }, Arrangement.spacedBy(20.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    T("Show", 16, 600)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Source("Mac", "desktopcomputer", m.macInput, m.showsMac, Modifier.weight(1f)); Source("Xbox", "gamecontroller.fill", Monitor.XBOX, m.showsXbox, Modifier.weight(1f)) }
                    m.advice?.let { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Sym("exclamationmark.circle", 20, p.warn); T(it, 15, color = p.warn) } }
                }
                Level("Brightness", "${m.brightness}%") { DimSlider(m.brightness, "Monitor brightness", amber, p.track, Color.White, Modifier.fillMaxWidth()) { home.setMonitorBrightness(it) } }
                Level("Volume", if (m.muted) "Muted" else "${m.volume}%") { Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.tap("Mute", m.muted) { home.setMonitorMuted(!m.muted) }.size(52.dp, 44.dp).background(if (m.muted) p.selection else SolidColor(p.track), RoundedCornerShape(14.dp)), Alignment.Center) { Sym(if (m.muted) "speaker.slash.fill" else "speaker.wave.2.fill", 22, if (m.muted) Color.White else p.ink) }
                    DimSlider(m.volume, "Monitor volume", across(0xB065C8, 0x7A5CFF), p.track, Color.White, Modifier.weight(1f).graphicsLayer { alpha = if (m.muted) 0.45f else 1f }) { home.setMonitorVolume(it) }
                } }
            }
        }
    }
}
@Composable
private fun Level(name: String, value: String, content: @Composable () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { Row { T(name, 16, 600, modifier = Modifier.weight(1f)); T(value, 16, 700, digits = true) }; content() }
@Composable
private fun Source(name: String, symbol: String, input: String, on: Boolean, modifier: Modifier) {
    val home = LocalHome.current; val p = pal; val c = if (on) Color.White else p.ink
    Row(modifier.tap("Show the $name", on) { home.setMonitorInput(input) }.background(if (on) p.selection else SolidColor(p.track), RoundedCornerShape(18.dp)).height(66.dp).padding(horizontal = 15.dp), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) { Sym(symbol, 26, c); Column { T(name, 16, 600, c); T(input, 14, color = c.copy(alpha = 0.85f)) } }
}
