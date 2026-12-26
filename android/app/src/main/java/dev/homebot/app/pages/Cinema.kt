package dev.homebot.app.pages

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant

private val night = hex(0x0A1024)
private val moods = listOf("all" to "All", "scary" to "Scary", "funny" to "Funny", "hindi" to "Hindi", "short" to "Under 2 hours", "anime" to "Anime", "saved" to "Saved")

@Composable
fun FilmPicture(kind: String, id: String?, modifier: Modifier) = Box(modifier.background(diagonal(0x2B3A6B, 0x151D3D)), Alignment.Center) { Sym("film", 28, Color.White.copy(alpha = 0.4f)); if (id != null) WebPicture(filmArt(kind, id), Modifier.fillMaxSize()) }

/** The title as its own lettering, or in plain words when there is none. */
@Composable
private fun FilmLogo(id: String?, title: String, width: Dp = 230.dp, height: Dp = 78.dp) {
    var bad by remember(id) { mutableStateOf(id == null) }
    if (bad) T(title, 26, 700, Color.White, lines = 2, shrink = 0.75f, modifier = Modifier.widthIn(max = width))
    else WebPicture(filmArt("logo", id!!), Modifier.size(width, height).semantics { contentDescription = title }, ContentScale.Fit, Alignment.BottomStart) { bad = true }
}
@Composable
private fun shade() = Modifier.background(Brush.verticalGradient(listOf(night.copy(alpha = 0.15f), night.copy(alpha = 0.35f), night.copy(alpha = 0.92f))))

@Composable
private fun MovieLights(modifier: Modifier = Modifier) {
    val home = LocalHome.current; val m = home.modes.firstOrNull { it.id == "movie" } ?: return; val on = home.mode == "movie"
    Pill(if (on) "Movie lights on" else "Movie lights", modifier, if (on) "lightbulb.led.fill" else "lightbulb.led", SolidColor(hex(0xFFDFA0)), hex(0x6A3200), on = on) { home.run(m) }
}

@Composable
fun CinemaPage() {
    val home = LocalHome.current; val nav = LocalNav.current; val c = home.cinema; val p = pal
    var mood by remember { mutableStateOf("all") }; var kind by remember { mutableStateOf("both") }; var all by remember { mutableStateOf(nav.take("cinema") == "all") }; var text by remember { mutableStateOf("") }; var query by remember { mutableStateOf("") }
    val type = if (all) mapOf("films" to "movie", "series" to "series")[kind] else null; val key = CinemaStore.key(mood, type, query); val playing = c.screen?.playing; val scope = rememberCoroutineScope()
    if (home.canLoad) {
        Every(0, home.link, c) { delay(if (c.loadShelf()) 300_000 else 15_000) }
        Every(0, home.link, c) { c.loadScreens(); delay(if (c.starting != null) 1500 else if (c.screen?.playing != null) 3000 else 5000) }
    }
    LaunchedEffect(home.canLoad, key) { if (home.canLoad || home.demo) c.loadRow(mood, type, query) }
    LaunchedEffect(text) { val t = text.trim(); if (t.length >= 2) delay(450); query = if (t.length >= 2) t else "" }
    androidx.activity.compose.BackHandler(all || text.isNotEmpty()) { all = false; text = "" }
    Sheet("Cinema", beside = { Pill(c.screen?.name ?: "No screen", Modifier.widthIn(max = 170.dp), if (c.screen?.desktop != false) "display" else "iphone", p.card, p.ink, always = true) { nav.sheet = { Screens() } } }) {
        val problem = c.problem
        if (problem != null) { Card(gap = 14.dp) { T(problem, 16, color = p.muted); Pill("Try again", fill = p.selection, color = Color.White) { c.problem = null; scope.launch { c.loadShelf() } } }; return@Sheet }
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            c.starting?.let { Starting(it) } ?: playing?.let { Remote(it) }
            SearchField(text, "Search films and series") { text = it }
        }
        if (all || query.isNotEmpty()) {
            if (query.isEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically) { RoundButton("chevron.left", "Back", always = true) { all = false }; Segments(listOf("both" to "Both", "films" to "Films", "series" to "Series"), kind, Modifier.weight(1f), always = true) { kind = it } }
                Picks(moods, mood) { mood = it }
            } else T("Results for “$query”", 18, 700, lines = 1)
            Films(key, mood, query, { scope.launch { c.loadRow(mood, type, query) } }) { FilmGrid(it) }
            return@Sheet
        }
        CarryOn()
        Card(pad = 0.dp) {
            Row(Modifier.padding(start = 18.dp, end = 10.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically) { T("For you tonight", 19, 700, modifier = Modifier.weight(1f)); Pill("See all", symbol = "square.grid.2x2", fill = SolidColor(Color.Transparent), color = p.accent, always = true) { all = true } }
            Picks(moods.take(5), mood, Modifier.padding(start = 14.dp, top = 2.dp, bottom = 14.dp)) { mood = it }
            Films(key, mood, query, { scope.launch { c.loadRow(mood, type, query) } }) { list ->
                LazyRow(Modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 18.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) { items(list, { it.id }) { PosterCard(it, Modifier.width(132.dp)) } }
            }
        }
        Card(gap = 12.dp) {
            T("New episodes", 17, 700); val e = c.shelf?.episodes
            if (e == null) Waiting() else if (e.isEmpty()) T("Nothing in the next two weeks for the series you watch.", 15, color = p.muted) else for (x in e.take(4)) ComingRow(x)
        }
    }
}

@Composable
private fun Screens() {
    val c = LocalHome.current.cinema; val nav = LocalNav.current; val s = c.screens.orEmpty()
    SheetBody("Play on") {
        if (s.isEmpty()) T("Open Cinema on the Mac or a phone to play there.", 16, color = pal.muted)
        for (x in s) SheetRow(x.name, if (x.desktop) "display" else "iphone", x.id == c.screen?.id, x.playing?.title) { c.choose(x); nav.sheet = null }
    }
}

@Composable
private fun Films(key: String, mood: String, query: String, again: () -> Unit, show: @Composable (List<Film>) -> Unit) {
    val c = LocalHome.current.cinema; val list = c.rows[key]; val p = pal
    if (!list.isNullOrEmpty()) { key(key) { show(list) }; return }
    Column(Modifier.fillMaxWidth().heightIn(min = 220.dp).padding(20.dp), Arrangement.spacedBy(10.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        if (list != null) T(if (query.isNotEmpty()) "No film or series with that name." else if (mood == "saved") "Nothing saved yet. Tap a film, then Save." else "Nothing here tonight. Try another one.", 16, color = p.muted, align = TextAlign.Center)
        else if (c.failed[key] == true) { T("These didn’t load.", 16, color = p.muted); Pill("Try again", color = p.accent, act = again) } else Waiting()
    }
}
@Composable
private fun FilmGrid(list: List<Film>) = BoxWithConstraints {
    val n = (maxWidth / 116.dp).toInt().coerceIn(3, 7); var shown by remember { mutableIntStateOf(n * 8) }
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        for (row in list.take(shown).chunked(n)) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (f in row) PosterCard(f, Modifier.weight(1f)); repeat(n - row.size) { Spacer(Modifier.weight(1f)) } }
        if (list.size > shown) Pill("Show more", Modifier.fillMaxWidth(), always = true) { shown += n * 8 }
    }
}
@Composable
private fun PosterCard(f: Film, modifier: Modifier) {
    val c = LocalHome.current.cinema
    Column(modifier.tap("${f.title}, ${f.note}", always = true) { c.show(f) }) { FilmPicture("poster", f.id, Modifier.fillMaxWidth().aspectRatio(1 / 1.45f).clip(RoundedCornerShape(16.dp))); T(f.title, 14, 600, lines = 1, modifier = Modifier.padding(top = 7.dp)); T(f.note, 13, color = pal.muted, lines = 1) }
}
@Composable
private fun ComingRow(e: Coming) {
    val c = LocalHome.current.cinema; val p = pal
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).tap(always = true) { c.show(Film(e.id, "series", e.title)) }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            FilmPicture("poster", e.id, Modifier.size(46.dp, 67.dp).clip(RoundedCornerShape(11.dp)))
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) { T(e.title, 15, 600, lines = 1); T("Season ${e.season}, episode ${e.episode}", 14, color = p.muted, lines = 1); T(e.at(), 14, 700, if (e.out) p.ok else p.muted) }
        }
        if (e.out) RoundButton("play.fill", "Play ${e.title}", fill = p.selection) { c.play(e.id, "series", e.title, e.season, e.episode) }
    }
}

/** What was left half seen, one picture at a time. */
@Composable
private fun CarryOn() {
    val c = LocalHome.current.cinema; val on = c.screen?.playing?.id; val list = c.shelf?.going.orEmpty().filter { it.id != on }.take(6); val box = Modifier.fillMaxWidth().height(256.dp).clip(cardShape)
    if (list.isEmpty()) {
        val f = c.rows[CinemaStore.key("all", null)]?.firstOrNull { it.id != on }
        if (f == null) Box(box.background(diagonal(0x1C3F8F, 0x141D45)), Alignment.Center) { if (c.shelf == null) Waiting(Color.White) }
        else Hero(f.id, f.title, box, { c.show(f) }) { T(f.reason ?: "Picked for you", 17, 700, Color.White, lines = 2); OnPicture("Have a look", "play.fill", true) { c.show(f) } }
        return
    }
    val at = rememberPagerState { list.size }
    Box(box) {
        HorizontalPager(at, Modifier.fillMaxSize(), key = { list.getOrNull(it)?.id ?: it }) { i -> val g = list[i]
            Hero(g.id, g.title, Modifier.fillMaxSize(), { c.show(Film(g.id, g.type, g.title)) }) {
                if (g.season != null && g.episode != null) T("Season ${g.season}, episode ${g.episode}", 15, 600, Color.White)
                val m = g.minutesLeft
                if (g.resume && m != null) { val now by rememberNow(30_000); T("$m minute${if (m == 1) "" else "s"} left, done by ${clockText(Instant.ofEpochMilli(now + m * 60_000L))}", 17, 700, Color.White, lines = 1, shrink = 0.8f); Meter((g.progress ?: 0.0).toFloat(), SolidColor(Color.White), Modifier.padding(vertical = 3.dp), track = Color.White.copy(alpha = 0.3f)) }
                else T("Up next for you", 17, 700, Color.White)
                Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) { OnPicture(if (g.resume) "Carry on" else "Play", "play.fill", true) { c.play(g.id, g.type, g.title, g.season, g.episode) }; if (g.resume) OnPicture("From the start", "arrow.counterclockwise", false) { c.play(g.id, g.type, g.title, g.season, g.episode, true) } }
            }
        }
        if (list.size > 1) Row(Modifier.align(Alignment.TopEnd).padding(18.dp), Arrangement.spacedBy(6.dp)) { for (i in list.indices) Box(Modifier.size(if (i == at.currentPage) 18.dp else 7.dp, 7.dp).background(Color.White.copy(alpha = if (i == at.currentPage) 1f else 0.5f), CircleShape)) }
    }
}
@Composable
private fun Hero(id: String, title: String, modifier: Modifier, open: () -> Unit, words: @Composable ColumnScope.() -> Unit) = Box(modifier.tap(always = true, act = open)) {
    FilmPicture("background", id, Modifier.fillMaxSize()); Box(Modifier.fillMaxSize().then(shade()))
    Column(Modifier.align(Alignment.BottomStart).padding(18.dp), Arrangement.spacedBy(6.dp)) { FilmLogo(id, title); words() }
}
@Composable
private fun OnPicture(t: String, symbol: String, solid: Boolean, modifier: Modifier = Modifier, act: () -> Unit) = Pill(t, modifier, symbol, SolidColor(if (solid) Color.White else Color.White.copy(alpha = 0.22f)), if (solid) hex(0x14213F) else Color.White, act = act)

// The remote

@Composable
private fun Starting(s: CinemaStore.Start) {
    val c = LocalHome.current.cinema
    Row(Modifier.fillMaxWidth().background(across(0x1C3F8F, 0x141D45), cardShape).padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        FilmPicture("background", s.id, Modifier.size(96.dp, 58.dp).clip(RoundedCornerShape(14.dp)))
        Column(Modifier.weight(1f)) { T(s.name, 16, 700, Color.White, lines = 1); T("Finding the best version for ${c.screens?.firstOrNull { it.id == s.screen }?.name ?: "the screen"}", 14, color = Color.White.copy(alpha = 0.9f)) }
        Waiting(Color.White, modifier = Modifier.padding(end = 6.dp))
    }
}
/** Everything about what is on, in one card: there is no second page to open for the controls. */
@Composable
private fun Remote(p: CinemaScreen.Playing) {
    val home = LocalHome.current; val c = home.cinema; val now by rememberNow(1000); val at = p.position(maxOf(now, c.seen), c.seen); val d = maxOf(1.0, p.duration)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.fillMaxWidth().clip(cardShape)) {
            FilmPicture("background", p.id, Modifier.matchParentSize()); Box(Modifier.matchParentSize().background(Brush.verticalGradient(listOf(night.copy(alpha = 0.45f), night.copy(alpha = 0.4f), night.copy(alpha = 0.94f)))))
            CompositionLocalProvider(LocalInk provides Color.White) {
                Column(Modifier.padding(18.dp), Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { T("${p.doing} on ${c.screen?.name ?: ""}", 15, 700, modifier = Modifier.weight(1f), lines = 1); OnPicture("Stop", "stop.fill", false) { c.stop() } }
                    Spacer(Modifier.height(26.dp)); FilmLogo(p.id, p.title); p.part?.let { T(it, 15, 600) }
                    SeekLine(at, p.duration, "Position in the film", step = 30.0, marks = p.segments.filter { it.type != "postcredits" && it.end != null }.map { (it.start / d).toFloat() to (it.end!! / d).toFloat() }) { c.seek(it) }
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(22.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                        RoundButton("gobackward.10", "Back 10 seconds", size = 56.dp, icon = 34) { c.jump(-10.0) }
                        Box(Modifier.tap(if (p.paused) "Play" else "Pause") { c.pause() }.size(76.dp).background(Color.White, CircleShape), Alignment.Center) { Sym(if (p.paused) "play.fill" else "pause.fill", 40, hex(0x14213F)); if (p.doing == "Loading") Waiting(gold, 74.dp) }
                        RoundButton("goforward.30", "Forward 30 seconds", size = 56.dp, icon = 34) { c.jump(30.0) }
                    }
                    p.skippable(at)?.let { (name, to) -> Pill(name, Modifier.fillMaxWidth(), "forward.fill", SolidColor(gold), hex(0x3D2400)) { c.seek(to) } }
                }
            }
        }
        Card(gap = 12.dp) {
            val v = (p.volume ?: 0.0).whole(); Row { T("Volume", 16, 700, modifier = Modifier.weight(1f)); T("$v%", 16, 700, digits = true) }
            DimSlider(v, "Volume", pal.selection, pal.track, Color.White, Modifier.fillMaxWidth()) { c.setVolume(it) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { Following(p, now, Modifier.weight(1f)); MovieLights() }
        }
    }
}
@Composable
private fun Following(p: CinemaScreen.Playing, now: Long, modifier: Modifier) {
    val c = LocalHome.current.cinema; val id = p.id; val s = p.season; val e = p.episode
    if (id != null && s != null && e != null) {
        val f = c.following; val n = f?.after(s, e)
        Row(modifier.tap("Next episode", enabled = n?.out == true) { if (n != null) c.play(id, "series", p.title, n.season, n.episode) }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            if (n?.out == true) Sym("forward.end.fill", 22, pal.accent)
            Column { T("Next episode", 15, 700, lines = 1); T(if (n == null) if (f == null) " " else "This is the last one" else if (n.out) "Episode ${n.episode}${n.name?.let { ", $it" } ?: ""}" else "Episode ${n.episode}, out ${filmDay(n.airs)?.let { if (it == "Today" || it == "Tomorrow") it.lowercase() else it } ?: "soon"}", 14, color = pal.muted, lines = 2) }
        }
    } else { val left = maxOf(0.0, p.duration - p.position(now, c.seen)); Column(modifier) { T(if (p.duration > 0) "Done by ${clockText(Instant.ofEpochMilli(now + (left * 1000).toLong()))}" else "Playing", 16, 700); if (p.duration > 0) T("${(left / 60).toInt()} minutes left", 14, color = pal.muted) } }
}

// One title

/** The sheet that opens over the page: one Play button, never a list of versions. */
@Composable
fun FilmSheet(film: Film) {
    val home = LocalHome.current; val c = home.cinema; val nav = LocalNav.current; val p = pal; val scope = rememberCoroutineScope(); val k = if (c.open?.id == film.id) c.card else null
    var picked by remember(film.id) { mutableStateOf<FilmCard.Part?>(null) }; var season by remember(film.id) { mutableStateOf<Int?>(null) }; var hidden by remember(film.id) { mutableStateOf(false) }; var more by remember(film.id) { mutableStateOf(false) }
    LaunchedEffect(film.id) { c.loadCard() }
    LaunchedEffect(k) { if (picked == null) k?.next?.let { picked = it; season = it.season } }
    val year = film.year ?: k?.year; val rating = film.rating ?: k?.rating; val minutes = film.minutes ?: k?.minutes; val parts = k?.episodes.orEmpty(); val seasons = parts.map { it.season }.distinct().sorted()
    CompositionLocalProvider(LocalInk provides p.ink) {
        Column {
            Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState()).padding(horizontal = 18.dp), Arrangement.spacedBy(14.dp)) {
                Box(Modifier.fillMaxWidth().height(210.dp).clip(RoundedCornerShape(24.dp))) { FilmPicture("background", film.id, Modifier.fillMaxSize()); Box(Modifier.fillMaxSize().then(shade())); Box(Modifier.align(Alignment.BottomStart).padding(16.dp)) { FilmLogo(film.id, film.title) } }
                val facts = listOfNotNull(year?.toString(), (film.genres ?: k?.genres)?.firstOrNull()?.lowercase(), minutes?.let { if (it < 60) "$it minutes" else "${it / 60} h ${it % 60} min" }, rating?.let { "rated ${it.digits(1)}" }).joinToString(", ")
                if (facts.isNotEmpty()) T(facts, 15, 600, p.muted)
                val t = k?.overview
                if (!t.isNullOrEmpty()) T(t, 16, lines = if (more) 40 else if (film.isSeries) 3 else 6, modifier = Modifier.tap(always = true) { more = !more }) else if (c.cardProblem != null) T(c.cardProblem!!, 16) else if (k == null) Waiting()
                if (seasons.size > 1) Picks(seasons.map { "$it" to if (it == 0) "Specials" else "Season $it" }, season?.toString()) { season = it.toInt() }
                if (parts.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { for (e in parts) if (e.season == season) key(e.key) { Part(e, e == picked, k) { picked = e } } }
            }
            Column(Modifier.padding(horizontal = 18.dp).padding(top = 14.dp, bottom = 14.dp), Arrangement.spacedBy(10.dp)) {
                val on = c.screen?.name; val e = picked; val carry = k?.resume == true && (e == null || (e.season == k.season && e.episode == k.episode)); val what = if (film.isSeries && e != null) "${if (carry) "Carry on" else "Play"} episode ${e.episode}" else if (carry) "Carry on" else "Play"
                Row(Modifier.fillMaxWidth().tap(if (on == null) "Open Cinema on the Mac first" else "$what on $on", enabled = on != null) { c.play(film.id, film.type, film.title, e?.season, e?.episode) }.graphicsLayer { alpha = if (on == null) 0.55f else 1f }.background(p.selection, RoundedCornerShape(20.dp)).heightIn(min = 58.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { Sym(if (on == null) "display" else "play.fill", 24, Color.White); T(if (on == null) "Open Cinema on the Mac first" else "$what on $on", 17, 700, Color.White, lines = 1, shrink = 0.8f) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill(if (k?.saved == true) "Saved" else "Save", Modifier.weight(1f), if (k?.saved == true) "bookmark.fill" else "bookmark", enabled = k?.saved == false) { c.save(film) }
                    Pill(if (hidden) "Undo" else "Not for me", Modifier.weight(1.3f), if (hidden) "arrow.uturn.backward" else "hand.thumbsdown") { val undo = hidden; hidden = !undo; scope.launch { if (!c.dismiss(film, undo)) hidden = undo else if (!undo) home.say("${film.title} won’t be suggested again") } }
                }
            }
        }
    }
}
@Composable
private fun Part(e: FilmCard.Part, on: Boolean, card: FilmCard?, pick: () -> Unit) {
    val p = pal
    Row(Modifier.fillMaxWidth().tap(on = on, enabled = e.out, act = pick).background(if (on) p.track else Color.Transparent, RoundedCornerShape(18.dp)).heightIn(min = 60.dp).padding(horizontal = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(38.dp).background(if (on) p.selection else SolidColor(p.track), CircleShape), Alignment.Center) { T("${e.episode}", 16, 700, if (on) Color.White else p.ink) }
        Column(Modifier.weight(1f)) { T(e.name?.ifEmpty { null } ?: "Episode ${e.episode}", 15, 600, lines = 1)
            T(if (!e.out) filmDay(e.airs)?.let { "Out ${if (it == "Today" || it == "Tomorrow") it.lowercase() else "on $it"}" } ?: "Not out yet" else if (e.watched) "Watched" else if (card?.resume == true && e.season == card.season && e.episode == card.episode) "${card.minutesLeft ?: 0} minutes left" else "Not seen yet", 14, color = p.muted) }
        if (!e.out || on || e.watched) Sym(if (!e.out) "clock" else if (on) "play.fill" else "checkmark", 20, if (on) p.accent else p.muted)
    }
}
