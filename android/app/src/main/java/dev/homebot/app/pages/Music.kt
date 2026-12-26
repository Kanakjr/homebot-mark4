package dev.homebot.app.pages

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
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
import androidx.compose.ui.zIndex
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

@Composable
fun MusicPage() {
    val home = LocalHome.current; val nav = LocalNav.current; var open by remember { mutableStateOf(nav.take("crate")) }; val s = home.shelves; val p = pal
    if (home.canLoad) {
        Every(20_000, home.link) { home.loadSpeakers() }
        Every(0, home.link) { delay(if (home.loadShelves()) 1_800_000 else 15_000) }
    }
    // Spotify needs a moment before its queue follows a new song.
    LaunchedEffect(home.canLoad, home.player?.title, home.player?.shuffle) { delay(1000); if (home.canLoad) home.loadNext() }
    androidx.activity.compose.BackHandler(open != null) { open = null }
    Sheet("Music") {
        if (open != null && s != null) { OpenCrate(s, open!!, { open = null }) { open = it } }
        RecordPlayer(open == null)
        if (open != null) return@Sheet
        MoodBox()
        if (s == null) { Card { val t = home.shelvesProblem; if (t != null) T(t, 16, color = p.muted) else Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { Waiting(); T("Getting your records", 16, color = p.muted) } }; return@Sheet }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { for (c in s.crates.take(3)) CrateBox(c, Modifier.weight(1f)) { open = c.id } }
        if (s.tapes.isNotEmpty()) Card(pad = 16.dp, gap = 8.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) { T("Tapes", 17, 700, modifier = Modifier.weight(1f)); TextButton("All ${s.tapes.size} playlists") { open = "tapes" } }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (t in s.tapes.take(2)) Cassette(t, Modifier.weight(1f)) }
        }
        Listening.of(s.hours)?.let { ListeningCard(s.hours, it) }
    }
}

@Composable
private fun Turntable(art: String?, playing: Boolean, share: Float, size: Dp, tap: () -> Unit) {
    val turn = remember { Animatable(0f) }; val arm by animateFloatAsState(if (playing) 21 + 8 * share else 4f, spring(0.8f, 80f), label = "arm")
    LaunchedEffect(playing) { while (playing) turn.animateTo(turn.value + 360, tween(9000, easing = LinearEasing)) } // calm: 40 degrees a second
    Box(Modifier.size(size).tap(if (playing) "Pause" else "Play", act = tap)) {
        Canvas(Modifier.fillMaxSize()) {
            drawCircle(hex(0x15151B)); val r = this.size.width / 2
            for (i in 0..12) drawCircle(Color.White.copy(alpha = if (i % 4 == 0) 0.11f else 0.05f), r - 9.dp.toPx() - i * r * 0.035f, style = Stroke(1.dp.toPx()))
            drawCircle(Brush.sweepGradient(listOf(Color.Transparent, Color.White.copy(alpha = 0.16f), Color.Transparent, Color.Transparent, Color.White.copy(alpha = 0.12f), Color.Transparent, Color.Transparent)))
        }
        Artwork(art, Modifier.align(Alignment.Center).size(size * 0.5f).graphicsLayer { rotationZ = turn.value }.clip(CircleShape)); Box(Modifier.align(Alignment.Center).size(12.dp).background(hex(0xF4F1EA), CircleShape))
        Canvas(Modifier.align(Alignment.TopEnd).offset(x = size * 0.13f, y = 16.dp).size(44.dp, size * 0.72f)) { // the arm rests beside the record, and moves inwards with the song
            rotate(arm, Offset(this.size.width / 2, 0f)) { val x = this.size.width / 2; val w = 7.dp.toPx()
                drawRoundRect(across(0xF7F8FC, 0xB9BFCC), Offset(x - w / 2, 0f), Size(w, this.size.height * 0.84f), CornerRadius(w / 2)); drawRoundRect(hex(0x22242E), Offset(x - 9.dp.toPx(), this.size.height * 0.8f), Size(18.dp.toPx(), 32.dp.toPx()), CornerRadius(4.dp.toPx()))
                drawCircle(hex(0xEEF0F6), 20.dp.toPx(), Offset(x, 0f)); drawCircle(hex(0x3A3E4C), 8.dp.toPx(), Offset(x, 0f)) }
        }
    }
}

@Composable
private fun RecordPlayer(full: Boolean) {
    val home = LocalHome.current; val nav = LocalNav.current; val m = home.player; val c = rememberCover(m?.art); val white = SolidColor(Color.White.copy(alpha = 0.2f)); val on = home.speakers.firstOrNull { it.name == m?.speaker }
    val now by rememberNow(1000, m?.playing == true); val at = m?.position(maxOf(now, m.seen)) ?: 0.0
    Card(fill = c.wash, ink = Color.White, pad = 20.dp, gap = 14.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pill(m?.speaker?.ifEmpty { null } ?: home.speakers.firstOrNull { it.active == true }?.name ?: "Speaker", Modifier.weight(1f, false), on?.symbol ?: "hifispeaker", white) { nav.sheet = { SpeakerList() } }
            Spacer(Modifier.weight(0.01f)); if (m != null) Pill("${m.volume}%", symbol = if (m.volume == 0) "speaker.slash.fill" else "speaker.wave.2.fill", fill = white) { nav.sheet = { VolumeSheet() } }
        }
        if (full) Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), Alignment.Center) { Turntable(m?.art, m?.playing == true, if (m != null && m.duration > 0) (at / m.duration).toFloat().coerceIn(0f, 1f) else 0f, 232.dp) { if (m != null) home.playPause() } }
        Column { T(home.musicStarting?.let { "Starting $it" } ?: m?.let { Song.short(it.title) } ?: "Nothing playing", 25, 700, lines = 1, shrink = 0.7f); T(m?.artist ?: "Pick a record, or say what you’re in the mood for", 16, 600, lines = 1) }
        if (m != null && m.duration > 0) SeekLine(at, m.duration, "Position in the song", m.isSpotify) { home.seek(it) }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            val any = m != null; val sp = m?.isSpotify != false
            if (sp) RoundButton("shuffle", if (m?.shuffle == true) "Shuffle, on" else "Shuffle", fill = if (m?.shuffle == true) SolidColor(Color.White.copy(alpha = 0.28f)) else null, enabled = any) { home.shuffle() }
            RoundButton("backward.end.fill", "Previous song", size = 50.dp, icon = 32, enabled = any) { home.skip(false) }
            if (home.musicStarting != null) Box(Modifier.size(70.dp).background(Color.White, CircleShape), Alignment.Center) { Waiting(c.stops[1], 30.dp) } else PlayButton(70.dp, fill = SolidColor(Color.White), color = c.stops[1])
            RoundButton("forward.end.fill", "Next song", size = 50.dp, icon = 32, enabled = any) { home.skip(true) }
            if (sp) RoundButton(if (m?.repeating == "track") "repeat.1" else "repeat", "Repeat, ${mapOf("context" to "all", "track" to "this song")[m?.repeating] ?: "off"}", fill = if (m?.repeating in setOf("context", "track")) SolidColor(Color.White.copy(alpha = 0.28f)) else null, enabled = any) { home.cycleRepeat() }
        }
        home.comingUp.firstOrNull()?.let { s -> Row(Modifier.fillMaxWidth().tap("Next: ${s.title}. Shows the next songs", always = true) { nav.sheet = { SheetBody("Up next") { for (x in home.comingUp.take(12)) SongRow(x) } } }.background(Color.White.copy(alpha = 0.16f), RoundedCornerShape(18.dp)).padding(9.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { SongRow(s, "Next: ", Modifier.weight(1f)); Sym("list.bullet", 22) } }
    }
}
@Composable
private fun SongRow(s: Song, lead: String = "", modifier: Modifier = Modifier) = Row(modifier.semantics(true) {}, Arrangement.spacedBy(11.dp), Alignment.CenterVertically) { Artwork(s.art, Modifier.size(44.dp).clip(RoundedCornerShape(10.dp))); Column { T(lead + Song.short(s.title), 15, 600, lines = 1); T(s.artist, 13, 500, lines = 1) } }
private val Speaker.symbol get() = mapOf("Smartphone" to "iphone", "Computer" to "laptopcomputer", "TV" to "tv")[type] ?: "hifispeaker"
@Composable
private fun SpeakerList() {
    val home = LocalHome.current; val nav = LocalNav.current; val m = home.player
    SheetBody("Play on") {
        if (home.speakers.isEmpty()) T("No speakers found. Open Spotify on one, or say something to an Echo to wake it.", 16, color = pal.muted)
        for (s in home.speakers.take(8)) SheetRow(s.name, s.symbol, if (m != null) m.speaker == s.name else s.active == true) { home.play(s); nav.sheet = null }
    }
}
@Composable
private fun VolumeSheet() { val home = LocalHome.current; val v = home.player?.volume ?: 0; SheetBody("Volume, $v%") { DimSlider(v, "Volume", pal.selection, pal.track, Color.White, Modifier.fillMaxWidth(), height = 54.dp) { home.setVolume(it) } } }

private val ideas = listOf("Late night drive" to "Late night drive", "Old Emraan films" to "Songs from old Emraan Hashmi films", "Surprise me" to "Surprise me with something I would love but have not played much")
@Composable
private fun MoodBox() {
    val home = LocalHome.current; val p = pal; val focus = LocalFocusManager.current; var text by remember { mutableStateOf("") }; val busy = home.moodBusy
    fun ask(t: String) { focus.clearFocus(); home.askMood(t); text = "" }
    Card(pad = 14.dp, gap = 11.dp) {
        Row(Modifier.background(p.track, CircleShape).padding(start = 15.dp, end = 4.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            if (busy) Waiting(size = 22.dp) else Sym("sparkles", 22, hex(0xD63A83))
            Field(text, if (busy) "Finding songs" else "What are you in the mood for?", Modifier.weight(1f), action = ImeAction.Go, enabled = !busy, plain = true, go = { ask(text) }) { text = it }
            if (text.isNotBlank()) RoundButton("play.fill", "Find songs", fill = p.selection) { ask(text) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for ((name, words) in ideas) Box(Modifier.weight(name.length + 4f).tap(name, enabled = !busy) { ask(words) }.height(44.dp).background(p.track, CircleShape), Alignment.Center) { T(name, 14, 600, lines = 1, shrink = 0.8f) } }
    }
}

@Composable
private fun CrateBox(c: Crate, modifier: Modifier, open: () -> Unit) = Box(modifier.tap("${c.name}, ${c.note}", always = true, act = open).height(186.dp)) {
    val p = pal; val covers = c.covers
    BoxWithConstraints(Modifier.fillMaxSize()) { val w = maxWidth - 12.dp
        for (i in covers.indices.reversed()) { val size = w - 9.dp * i
            Box(Modifier.align(Alignment.BottomCenter).offset(y = -(46.dp + w * 0.15f * i)).size(size).graphicsLayer { rotationZ = listOf(0f, 1.6f, -1.8f, 1f)[i] }.clip(RoundedCornerShape(9.dp))) { Artwork(covers[i], Modifier.fillMaxSize()); Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = i * 0.13f))) } }
        val s = RoundedCornerShape(18.dp)
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(62.dp).lift(s, p, 10.dp, (-2).dp, 0.16f).background(p.card, s).padding(horizontal = 11.dp), Arrangement.Center) { T(c.name, 14, 700, lines = 1, shrink = 0.8f); T(c.note, 13, color = p.muted, lines = 1) }
    }
}
@Composable
private fun Cassette(t: Tape, modifier: Modifier = Modifier) {
    val home = LocalHome.current; val tint = hex(listOf<Long>(0x3557C9, 0xD98324, 0x1F9A78, 0xC2407E, 0x7A5CFF, 0xC4483A)[t.uri.sumOf { it.code } % 6])
    Column(modifier.tap("Play ${t.name}") { home.play(t) }.background(down(0x3A3D4B, 0x20222C), RoundedCornerShape(13.dp)).padding(start = 10.dp, end = 10.dp, top = 9.dp, bottom = 7.dp), Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally) {
        Column(Modifier.clip(RoundedCornerShape(8.dp))) {
            Box(Modifier.fillMaxWidth().background(hex(0xF6F2E8)).height(27.dp).padding(horizontal = 8.dp), Alignment.Center) { T(t.name, 13, 700, hex(0x1A1D2B), lines = 1) }
            Box(Modifier.fillMaxWidth().height(60.dp), Alignment.Center) { Artwork(t.art, Modifier.fillMaxSize()); Box(Modifier.fillMaxSize().background(tint.copy(alpha = 0.45f)))
                Canvas(Modifier.size(100.dp, 38.dp)) { drawRoundRect(hex(0x15161D), cornerRadius = CornerRadius(size.height / 2)); for (x in listOf(22.dp.toPx(), size.width - 22.dp.toPx())) { drawCircle(hex(0xF6F2E8), 13.dp.toPx(), Offset(x, size.height / 2)); for (i in 0..2) rotate(i * 60f, Offset(x, size.height / 2)) { drawLine(hex(0x20222C), Offset(x, size.height / 2 - 9.dp.toPx()), Offset(x, size.height / 2 + 9.dp.toPx()), 3.dp.toPx(), StrokeCap.Round) } } } }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(26.dp)) { repeat(3) { Box(Modifier.size(6.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape)) } }
    }
}
@Composable
private fun ListeningCard(h: Shelves.Hours, l: Listening) = Card(Modifier.semantics(true) { contentDescription = "${l.title}. ${l.detail}" }, gap = 8.dp) {
    val p = pal; val most = maxOf(1.0, h.minutes.max()); T(l.title, 18, 700); T(l.detail, 14, color = p.muted)
    Canvas(Modifier.fillMaxWidth().height(60.dp)) { val slot = size.width / 24; val w = slot * 0.7f; val loud = down(0xFFB04A, 0xE2553F); h.minutes.forEachIndexed { i, v -> val t = maxOf(w, (size.height * v / most).toFloat()); val o = Offset(i * slot + (slot - w) / 2, size.height - t); if (i in l.loud) drawRoundRect(loud, o, Size(w, t), CornerRadius(w / 2)) else drawRoundRect(hex(0x9A7BEA, 0.65f), o, Size(w, t), CornerRadius(w / 2)) } }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { for (t in if (clock24) listOf("00", "12", "23") else listOf("12 am", "Noon", "11 pm")) T(t, 13, color = p.muted) }
}

/** Records standing in a row. Swipe, or tap one to bring it to the front; tap the front one to play it. */
@Composable
private fun OpenCrate(s: Shelves, open: String, close: () -> Unit, go: (String) -> Unit) = Card(pad = 0.dp) {
    val home = LocalHome.current; val songs = s.crates.firstOrNull { it.id == open }?.songs.orEmpty(); val scope = rememberCoroutineScope()
    val tabs = s.crates.map { it.id to it.name } + (if (s.albums.isEmpty()) emptyList() else listOf("albums" to "Saved albums")) + if (s.tapes.isEmpty()) emptyList() else listOf("tapes" to "Tapes")
    Row(Modifier.padding(start = 8.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) { RoundButton("chevron.left", "Back", always = true, act = close); Picks(tabs, open, Modifier.weight(1f), go) }
    if (open == "tapes") { Column(Modifier.padding(16.dp), Arrangement.spacedBy(14.dp)) { for (r in s.tapes.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (t in r) Cassette(t, Modifier.weight(1f)); if (r.size == 1) Spacer(Modifier.weight(1f)) } }; return@Card }
    val art = if (open == "albums") s.albums.map { it.art } else songs.map { it.art }
    if (art.isEmpty()) { T("Nothing in here yet.", 16, color = pal.muted, modifier = Modifier.padding(20.dp)); return@Card }
    key(open) {
        val at = rememberPagerState(minOf(3, (art.size - 1) / 2)) { art.size }; val i = at.currentPage.coerceIn(art.indices)
        fun play() { if (open == "albums") home.play(s.albums[i]) else home.play(songs, songs[i]) }
        BoxWithConstraints(Modifier.fillMaxWidth().padding(vertical = 16.dp)) {
            val size = 210.dp; val step = 88.dp
            HorizontalPager(at, Modifier.fillMaxWidth().height(size + 12.dp), PaddingValues(horizontal = (maxWidth - step) / 2), PageSize.Fixed(step), beyondViewportPageCount = 3) { n ->
                Box(Modifier.fillMaxSize().zIndex(-abs(n - i).toFloat()), Alignment.Center) {
                    Box(Modifier.requiredSize(size).graphicsLayer { val d = n - at.currentPage - at.currentPageOffsetFraction; val t = d.coerceIn(-1f, 1f); rotationY = -46f * t; cameraDistance = 14f; val k = 1 - 0.13f * minOf(1f, abs(d)); scaleX = k; scaleY = k; translationX = this.size.width * 0.2f * t; alpha = if (abs(d) > 3) (4 - abs(d)).coerceIn(0f, 1f) else 1f }
                        .tap(always = true) { if (n == i) play() else scope.launch { at.animateScrollToPage(n) } }.clip(RoundedCornerShape(14.dp))) { Artwork(art[n], Modifier.fillMaxSize()); Box(Modifier.fillMaxSize().graphicsLayer { alpha = (abs(n - at.currentPage - at.currentPageOffsetFraction) * 0.14f).coerceAtMost(0.4f) }.background(Color.Black)) }
                }
            }
        }
        Column(Modifier.padding(horizontal = 18.dp).padding(bottom = 18.dp), Arrangement.spacedBy(12.dp)) {
            Column { T(if (open == "albums") s.albums[i].name else Song.short(songs[i].title), 20, 700, lines = 1); T(if (open == "albums") s.albums[i].by else songs[i].artist, 15, color = pal.muted, lines = 1) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { if (open != "albums") Pill("Shuffle", Modifier.weight(1f), "shuffle", enabled = home.musicStarting == null) { home.play(songs.shuffled()) }; Pill("Play this record", Modifier.weight(1.6f), "play.fill", pal.selection, Color.White, enabled = home.musicStarting == null) { play() } }
        }
    }
}
