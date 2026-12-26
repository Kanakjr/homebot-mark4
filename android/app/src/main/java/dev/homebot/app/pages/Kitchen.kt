package dev.homebot.app.pages

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import dev.homebot.app.home.*
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate

/** What to cook, how to set the cooker, and what to buy. */
@Composable
fun KitchenPage() {
    val home = LocalHome.current; val nav = LocalNav.current; val k = home.kitchen; val p = pal
    LaunchedEffect(Unit) { nav.take("kitchen")?.let { o -> KitchenStore.Tab.entries.firstOrNull { it.title.equals(o, true) }?.let { k.tab = it; k.open = null } ?: run { k.open = o } } }
    if (home.canLoad) Every(0, home.link, k) { k.load(); delay(if (k.state?.cook == null) 20_000 else 4000) }
    BackHandler(k.open != null || k.tab != KitchenStore.Tab.Tonight) { if (k.open != null) k.open = null else k.tab = KitchenStore.Tab.Tonight }
    val r = k.recipe(k.open)
    key(k.tab, k.open) { Sheet(if (r != null) null else "Kitchen") {
        if (k.book == null || k.state == null) { Card(gap = 12.dp) { val why = k.problem; if (why != null) T(why, 16, color = p.muted) else Box(Modifier.fillMaxWidth().height(200.dp), Alignment.Center) { Waiting() } }; return@Sheet }
        if (r != null) { RecipeView(r); return@Sheet }
        Picks(KitchenStore.Tab.entries.map { it.name to it.title }, k.tab.name) { k.tab = KitchenStore.Tab.valueOf(it) }
        when (k.tab) { KitchenStore.Tab.Tonight -> Tonight(); KitchenStore.Tab.Week -> Week(); KitchenStore.Tab.Recipes -> Recipes(); KitchenStore.Tab.Groceries -> Groceries(); KitchenStore.Tab.Fish -> Fish(); KitchenStore.Tab.Cooker -> Cooker() }
    } }
}

// Pieces

@Composable
private fun Facts(r: Recipe, muted: Color) = Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) { for ((n, u) in listOf("${r.minutes}" to "min", "${r.protein.toInt()}" to "g protein", "${r.kcal}" to "kcal")) Row { T(n, 24, 700, modifier = Modifier.alignByBaseline(), tight = -0.02f); T(" $u", 14, 500, muted, Modifier.alignByBaseline()) } }
@Composable
private fun Modifier.glass(r: Dp = 18.dp) = background(if (pal.dark) hex(0xA0B9FF, 0.13f) else Color.White.copy(alpha = 0.5f), RoundedCornerShape(r))
/** The settings, two beside each other: they are read from a distance. */
@Composable
private fun Settings(list: List<Triple<String, String, String>>) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { for (row in list.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for ((icon, value, name) in row)
    Row(Modifier.weight(1f).glass().heightIn(min = 60.dp).padding(horizontal = 12.dp, vertical = 8.dp).semantics(true) {}, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Sym(icon, 22); Column { T(value, 17, 700, lines = 1, shrink = 0.7f); T(name, 13, 500, pal.lightsMuted, lines = 1) } } } }

enum class Look { Main, Quiet, Plain, Glass }
@Composable
fun KitchenButton(text: String, icon: String?, modifier: Modifier = Modifier, look: Look = Look.Main, height: Dp = 52.dp, enabled: Boolean = true, act: () -> Unit) {
    val p = pal; val fill = when (look) { Look.Main -> hex(if (p.dark) 0xFFC04D else 0x371700); Look.Quiet -> p.track; Look.Plain -> if (p.dark) p.track else Color.White; Look.Glass -> if (p.dark) hex(0xA0B9FF, 0.13f) else Color.White.copy(alpha = 0.5f) }
    val ink = when (look) { Look.Main -> if (p.dark) hex(0x2B1700) else Color.White; Look.Glass -> p.lightsInk; else -> p.ink }
    Row(modifier.tap(text, enabled = enabled, act = act).heightIn(min = height).background(fill, CircleShape).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { icon?.let { Sym(it, 21, ink) }; T(text, if (height > 60.dp) 18 else 16, 700, ink, lines = 1, shrink = 0.8f) }
}
/** What can be said here. Tapping it starts talking. */
@Composable
fun AskByVoice(says: String, hint: String, modifier: Modifier = Modifier) {
    val talk = LocalTalk.current
    Row(modifier.fillMaxWidth().tap("$says. Starts talking to HomeBot") { talk.begin() }.card(pal.card, 11.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) { Box(Modifier.size(46.dp).background(diagonal(0x3F6BFF, 0x9A5CFF), CircleShape), Alignment.Center) { Sym("waveform", 24, Color.White) }; Column(Modifier.weight(1f)) { T(says, 16, 600, lines = 2); T(hint, 14, color = pal.muted, lines = 2) } }
}
private fun eatAt(now: Long, r: Recipe) = "Start now and you eat at ${clockText(Instant.ofEpochMilli(now + r.minutes * 60_000L))}"

// Tonight

@Composable
private fun Tonight() {
    val home = LocalHome.current; val k = home.kitchen; val p = pal; val now by rememberNow(if (k.state?.cook != null) 1000 else 30_000); val r = k.tonight; val c = k.state?.cook
    k.cooking?.let { x -> Row(Modifier.fillMaxWidth().tap("${x.title}, cooking now", always = true) { k.following = true }.card(p.card), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Sym("flame.fill", 26, p.warn); Column(Modifier.weight(1f)) { T(x.title, 16, 700, lines = 1); T(c?.let { "Step ${it.step + 1} of ${it.steps.size}: ${it.now.title}" } ?: "", 14, color = p.muted, lines = 1) }; k.left(now)?.let { T(cookClock(it), 24, 700, digits = true) }; Sym("chevron.right", 20, p.muted) } }
    if (r != null) Card(fill = p.lights, ink = p.lightsInk, gap = 12.dp, pad = 20.dp) {
        val muted = p.lightsMuted
        T(if (r.serves == 1) "Tonight, one plate" else "Tonight, ${r.serves} plates: dinner and tomorrow’s lunch", 14, 600, muted); T(r.title, 29, 700, tight = -0.02f); T(eatAt(now, r), 15, 500, muted); Facts(r, muted)
        val cook = r.cooker; if (cook != null) CombiView(cook, Modifier.fillMaxWidth().padding(horizontal = 6.dp), r.cookMinutes(k)) else PanView(r, Modifier.fillMaxWidth())
        Settings(r.pills(k)); r.steamLine?.let { T(it, 14, 500, muted) }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { KitchenButton("Start cooking", "play.fill", Modifier.weight(1.3f)) { k.start(r) }; KitchenButton("Not this", "arrow.triangle.2.circlepath", Modifier.weight(1f), Look.Glass) { k.today?.let { k.plan(it, null) } } }
        if (cook != null) { if (cook.level2.isNotEmpty()) Level("Level 2, top", cook.level2, r); if (cook.level1.isNotEmpty()) Level("Level 1, bottom", cook.level1.replace("crisper ", ""), r) }
        More("Whole recipe", "Every step", "list.bullet") { k.pan = false; k.open = r.id }; if (r.pan != null) More("No cooker?", "Pan version", "frying.pan") { k.pan = true; k.open = r.id }
    }
    Cards {
        Card(gap = 8.dp) { T("Or one of these", 17, 700); for (x in others(k)) Row(Modifier.fillMaxWidth().tap("${x.title}, ${x.short}", always = true) { k.pan = false; k.open = x.id }.heightIn(min = 58.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Plate(x, 54.dp); Column { T(x.title, 15, 700, lines = 2); T(x.short, 14, color = p.muted) } } }
        Card(gap = 12.dp) { T("The next days", 17, 700)
            val list = k.state?.week.orEmpty(); for (row in (list.map<_, KitchenState.Day?> { it } + null).take(8).chunked(4)) Row { for (d in row) { val x = d?.let { k.recipe(it.recipe) }
                Column(Modifier.weight(1f).tap(if (d == null) "The week’s plan" else "${d.day.say("EEEE")}, ${x?.title}", always = true) { if (d == null) k.tab = KitchenStore.Tab.Week else { k.pan = false; k.open = d.recipe } }, Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
                    if (d == null) { Box(Modifier.size(56.dp).background(p.track, CircleShape), Alignment.Center) { Sym("chevron.right", 24, p.accent) }; T("Plan", 13, 600, p.accent) } else { if (x != null) Plate(x, 56.dp); T(d.day.say("EEE"), 13, 600, p.muted) } } }; repeat(4 - row.size) { Spacer(Modifier.weight(1f)) } } }
        val need = r?.ingredients?.map { it.item }?.toSet().orEmpty(); val all = k.state?.groceries.orEmpty().filter { it.item in need }; val missing = all.filter { !it.have }
        Card(gap = 6.dp) { T(if (missing.isEmpty()) "It is all here" else "Is it all here?", 17, 700)
            for (g in (missing + all.filter { it.have }).take(4)) Row(Modifier.fillMaxWidth().tap("${g.name}, ${if (g.have) "at home" else "not at home"}") { k.have(g, !g.have) }.heightIn(min = 50.dp), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) { FoodIcon(g.item, 36.dp); Column(Modifier.weight(1f)) { T(g.name, 15, 600); T(if (g.have) if (g.staple) "In the cupboard" else "At home" else "Not at home", 14, color = if (g.have) p.muted else p.warn) }; Sym(if (g.have) "checkmark" else "cart", 21, if (g.have) p.ok else p.warn) }
            KitchenButton("The list", "cart", Modifier.fillMaxWidth(), Look.Quiet, 46.dp) { k.tab = KitchenStore.Tab.Groceries } }
    }
}
/** What sits on a level, with the picture of the ingredient that gives it its name. */
@Composable
private fun Level(level: String, what: String, r: Recipe) {
    val item = if ("rice" in what) "rice" else (r.ingredients.firstOrNull { i -> what.split(" ").any { it in i.text.lowercase() } } ?: r.ingredients.firstOrNull())?.item ?: "rice"
    Row(Modifier.fillMaxWidth().glass().heightIn(min = 60.dp).padding(horizontal = 12.dp).semantics(true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { if (what == "water") Box(Modifier.size(40.dp), Alignment.Center) { Sym("drop.fill", 28, hex(0x4FB3E8)) } else FoodIcon(item, 40.dp); Column { T(level, 13, 500, pal.lightsMuted); T(what.capital(), 16, 700) } }
}
@Composable
private fun More(a: String, b: String, icon: String, act: () -> Unit) = Row(Modifier.fillMaxWidth().tap(a, always = true, act = act).glass().heightIn(min = 60.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Box(Modifier.size(40.dp), Alignment.Center) { Sym(icon, 24) }; Column(Modifier.weight(1f)) { T(a, 13, 500, pal.lightsMuted); T(b, 16, 700) }; Sym("chevron.right", 20, pal.lightsMuted) }
/** One of each other kind, and something quick. */
private fun others(k: KitchenStore): List<Recipe> {
    val all = k.book?.recipes ?: return emptyList(); val now = k.tonight ?: return emptyList(); val planned = k.state?.week?.map { it.recipe }?.toSet().orEmpty(); val day = LocalDate.now().toEpochDay().toInt()
    fun one(test: (Recipe) -> Boolean): Recipe? { val x = all.filter { it.id != now.id && test(it) }; val from = x.filter { it.id !in planned }.ifEmpty { x }; return if (from.isEmpty()) null else from[day % from.size] }
    val kinds = listOf("fish", "chicken", "veg").filter { it != now.kind }.mapNotNull { n -> one { it.kind == n && it.meal == "dinner" } }
    return kinds + listOfNotNull(one { it.minutes <= 20 && it !in kinds })
}

// Week

@Composable
private fun Week() {
    val home = LocalHome.current; val k = home.kitchen; val nav = LocalNav.current; val p = pal; val days = k.state?.week.orEmpty().mapNotNull { d -> k.recipe(d.recipe)?.let { d to it } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { days.forEachIndexed { i, (d, r) -> key(d.date) {
        val ink = if (i == 0) p.lightsInk else p.ink; val muted = if (i == 0) p.lightsMuted else p.muted
        Row(Modifier.fillMaxWidth().card(if (i == 0) p.lights else p.card, 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).tap("${d.day.say("EEEE")}, ${r.title}, ${r.minutes} minutes, ${r.tool}", always = true) { k.pan = false; k.open = r.id }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Column(Modifier.width(40.dp), horizontalAlignment = Alignment.CenterHorizontally) { T(d.day.say("EEE"), 14, 600, muted); T(d.day.say("d"), 23, 700, ink) }; Plate(r, 72.dp)
                Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) { T(r.title, 16, 700, ink, lines = 2); Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) { Sym(r.toolIcon, 17, muted); T("${r.tool}, ${r.minutes} min", 14, 500, muted) } }
            }
            RoundButton("ellipsis", "Change ${d.day.say("EEEE")}", color = muted) { nav.sheet = { ChangeDay(d, r) } }
        }
    } } }
    Cards {
        Card(gap = 10.dp) { Row(verticalAlignment = Alignment.CenterVertically) { T("Protein a plate", 17, 700, modifier = Modifier.weight(1f)); T("grams, estimated", 14, color = p.muted) }
            Row(Modifier.height(180.dp), Arrangement.spacedBy(9.dp), Alignment.Bottom) { days.forEachIndexed { i, (d, r) -> Column(Modifier.weight(1f).semantics(true) {}, Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) { T("${r.protein.toInt()}", 14, 600); Box(Modifier.fillMaxWidth().height((r.protein / 60 * 130).toInt().coerceAtLeast(8).dp).background(if (i == 0) p.barNow else p.bars, RoundedCornerShape(9.dp))); T(d.day.say("EEEEE"), 13, 600, p.muted) } } } }
        val fish = days.filter { it.second.kind == "fish" }; val veg = days.filter { it.second.kind == "veg" }; val more = days.count { it.second.serves > 1 }; val names = { x: List<Pair<KitchenState.Day, Recipe>> -> x.map { it.first.day.say("EEEE") }.let { if (it.size > 1) it.dropLast(1).joinToString(", ") + " and " + it.last() else it.first() } }
        Card(gap = 14.dp) { T("What is in it", 17, 700)
            Rule("fish", if (fish.size == 1) "One fish day" else "${fish.size} fish days", if (fish.isEmpty()) "Two a week is the plan" else names(fish), 0x2C70E0); Rule("leaf", if (veg.isEmpty()) "No day without meat" else if (veg.size == 1) "One day without meat" else "${veg.size} days without meat", if (veg.isEmpty()) "One a week is the plan" else names(veg), 0x3C8B4A)
            Rule("takeoutbag.and.cup.and.straw", "Leftovers for lunch", if (more == 0) "None this week" else "After $more of ${days.size} dinners", 0xC96A1E) }
        Card(gap = 14.dp) { Row { T("Still to buy", 17, 700, modifier = Modifier.weight(1f)); T("${k.toBuy.size} items", 14, 600, p.muted) }
            for (row in k.toBuy.take(10).chunked(5)) Row { for (g in row) Box(Modifier.weight(1f), Alignment.Center) { FoodIcon(g.item, 48.dp) }; repeat(5 - row.size) { Spacer(Modifier.weight(1f)) } }; KitchenButton("Check the list", "cart", Modifier.fillMaxWidth(), Look.Quiet, 46.dp) { k.tab = KitchenStore.Tab.Groceries } }
    }
    AskByVoice("“What are we eating this week?”", "Or: how do I make the khichdi, what do I still need to buy")
}
@Composable
private fun Rule(icon: String, a: String, b: String, c: Long) = Row(Modifier.semantics(true) {}, Arrangement.spacedBy(11.dp), Alignment.CenterVertically) { Box(Modifier.size(40.dp).background(pal.track, CircleShape), Alignment.Center) { Sym(icon, 21, if (pal.dark) hex(c).softened(0.5f, 0xFFFFFF) else hex(c)) }; Column { T(a, 15, 600); T(b, 14, color = pal.muted) } }
@Composable
private fun ChangeDay(d: KitchenState.Day, r: Recipe) {
    val k = LocalHome.current.kitchen; val nav = LocalNav.current; var step by remember { mutableStateOf("") }; val days = k.state?.week.orEmpty().filter { it.date != d.date }
    SheetBody(when (step) { "swap" -> "Swap ${d.day.say("EEEE")} with"; "else" -> "Something else on ${d.day.say("EEEE")}"; else -> "${d.day.say("EEEE")}: ${r.title}" }) {
        when (step) {
            "swap" -> for (x in days) SheetRow("${x.day.say("EEEE")}: ${k.recipe(x.recipe)?.title ?: ""}") { k.swap(d, x); nav.sheet = null }
            "else" -> for (x in k.book?.recipes.orEmpty()) if (x.meal == "dinner" && x.id != r.id) SheetRow(x.title, note = "${x.minutes} min") { k.plan(d, x); nav.sheet = null }
            else -> { SheetRow(mapOf("fish" to "Another fish", "veg" to "Another without meat")[r.kind] ?: "Another chicken dish", "arrow.triangle.2.circlepath") { k.plan(d, null); nav.sheet = null }; SheetRow("Swap with another day", "calendar") { step = "swap" }; SheetRow("Something else", "book") { step = "else" } }
        }
    }
}

// Recipes

@Composable
private fun Recipes() {
    val k = LocalHome.current.kitchen; val p = pal; var kind by remember { mutableStateOf("all") }
    Picks(listOf("all" to "All", "chicken" to "Chicken", "fish" to "Fish", "veg" to "No meat", "pan" to "Pan", "quick" to "20 minutes"), kind) { kind = it }
    val list = k.book?.recipes.orEmpty().filter { kind == "all" || it.kind == kind || kind == "pan" && (it.cooker == null || it.pan != null) || kind == "quick" && it.minutes <= 20 }
    BoxWithConstraints { val n = (maxWidth / 170.dp).toInt().coerceIn(2, 5); Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (row in list.chunked(n)) Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
        for (r in row) Column(Modifier.weight(1f).fillMaxHeight().tap("${r.title}, ${r.short}", always = true) { k.pan = kind == "pan" && r.pan != null; k.open = r.id }.card(p.card, 13.dp), Arrangement.spacedBy(7.dp), Alignment.CenterHorizontally) { Plate(r, 112.dp); T(r.title, 15, 700, lines = 2, align = TextAlign.Center); Spacer(Modifier.weight(1f)); T(r.short, 13, 500, p.muted, lines = 1, shrink = 0.85f) }
        repeat(n - row.size) { Spacer(Modifier.weight(1f)) } } } }
}
@Composable
private fun RecipeView(r: Recipe) {
    val home = LocalHome.current; val k = home.kitchen; val p = pal; val muted = p.lightsMuted; val pan = k.pan && r.pan != null; val now by rememberNow(30_000)
    Row(verticalAlignment = Alignment.CenterVertically) { RoundButton("chevron.left", "Back", icon = 26, always = true) { k.open = null }; T("Recipe", 24, 700) }
    Card(fill = p.lights, ink = p.lightsInk, gap = 13.dp, pad = 20.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) { Plate(r, 118.dp); T(r.title, 25, 700, tight = -0.02f, modifier = Modifier.weight(1f)) }
        Facts(r, muted); T("Estimates for one plate, with ${r.satfat.short()} g saturated fat. ${eatAt(now, r)}.", 14, 500, muted)
        if (r.pan != null) Segments(listOf("combi" to "Combi", "pan" to "Pan"), if (pan) "pan" else "combi", Modifier.fillMaxWidth(), if (p.dark) p.track else Color.White.copy(alpha = 0.4f), p.lightsInk, always = true) { k.pan = it == "pan" }
        Settings(if (pan) listOf(Triple("frying.pan", "Non-stick", "Pan"), Triple("flame", "Medium-high", "Heat"), Triple("thermometer.medium", "74 °C inside", "Chicken"), Triple("drop", "Own pot", "Rice")) else r.pills(k))
        val c = r.cooker; if (!pan && c != null) { r.steamLine?.let { T(it, 14, 500, muted) }; c.minutes?.let { YourTime(r, it, c) } }
        KitchenButton("Start cooking", "play.fill", Modifier.fillMaxWidth()) { k.start(r, pan) }
        if (r.meal == "dinner" && k.today?.recipe != r.id) KitchenButton("Make it tonight’s dinner", "calendar", Modifier.fillMaxWidth(), Look.Glass) { k.today?.let { k.plan(it, r); k.open = null; k.tab = KitchenStore.Tab.Tonight } }
    }
    Cards {
        Card { Row(Modifier.padding(bottom = 6.dp)) { T("You need", 17, 700, modifier = Modifier.weight(1f)); T("For ${r.serves}", 15, 700, p.muted) }
            r.ingredients.forEachIndexed { i, x -> if (i > 0) Rule(); Row(Modifier.heightIn(min = 58.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { FoodIcon(x.item, 42.dp); T(x.text, 15, 600) } }
            if (r.spices.isNotEmpty()) { Rule(); Row(Modifier.padding(top = 12.dp), Arrangement.spacedBy(12.dp)) { FoodIcon("spice", 42.dp); T(r.spices.joinToString(", "), 14, color = p.muted) } } }
        Card(gap = 15.dp) { T("Steps", 17, 700)
            (if (pan) r.pan.orEmpty() else r.steps).forEachIndexed { i, s -> Row(Modifier.semantics(true) {}, Arrangement.spacedBy(12.dp)) { Box(Modifier.size(28.dp).background(p.track, CircleShape), Alignment.Center) { T("${i + 1}", 14, 700) }
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { T(s.title, 15, 700); T(when (s.kind) { "set" -> s.points.joinToString(". ") + "."; "cook" -> listOfNotNull(s.minutes?.let { "${r.cookMinutes(k) ?: it.toInt()} minutes." }, s.points.joinToString(" ") { "$it." }).joinToString(" "); else -> s.text }, 15, color = p.muted) } } }
            val (text, sure) = source(r, pan); Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Sym(if (sure) "checkmark.seal" else "book", 19, if (sure) p.ok else p.warn); T(text, 14, 600, if (sure) p.ok else p.warn) } }
    }
}
@Composable private fun Rule() = Box(Modifier.fillMaxWidth().height(1.dp).background(pal.track))
private fun source(r: Recipe, pan: Boolean): Pair<String, Boolean> {
    if (pan) return "Pan version not tested yet, so go by 74 °C and not by the clock" to false
    val c = r.cooker ?: return "Done when: ${r.done.replaceFirstChar { it.lowercase() }}" to true; val n = c.note?.let { ". $it" } ?: ""
    return when (c.source) { "Ninja chart" -> "Setting from Ninja’s own chart$n" to true; "community" -> "Other cooks’ timing, so check early$n" to false; else -> "Worked out from Ninja’s settings, so check early$n" to false }
}
/** The time that works in this kitchen. */
@Composable
private fun YourTime(r: Recipe, own: Int, c: Recipe.Cooker) {
    val k = LocalHome.current.kitchen; val now = r.cookMinutes(k) ?: own
    Row(Modifier.fillMaxWidth().glass().padding(start = 14.dp, top = 6.dp, bottom = 6.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { T(if (now == own) "The recipe says ${c.range ?: "$own"} minutes" else "Your time: $now minutes", 15, 700); T(if (now == own) "Change it if your cooker needs more or less" else "The recipe says ${c.range ?: "$own"}", 13, color = pal.lightsMuted) }
        RoundButton("minus", "One minute less", enabled = now > 3) { k.keep(r, if (now - 1 == own) null else now - 1) }; T("$now", 21, 700, digits = true, align = TextAlign.Center, modifier = Modifier.width(32.dp)); RoundButton("plus", "One minute more") { k.keep(r, if (now + 1 == own) null else now + 1) }
    }
}

// Groceries

@Composable
private fun Groceries() {
    val k = LocalHome.current.kitchen; val all = k.state?.groceries.orEmpty(); val p = pal
    T("For the next seven days, sorted by shop. Tap what you have.", 15, color = p.muted)
    Cards {
        Shop("Instamart", "Vegetables and the rest", 0xC2410C, all.filter { it.shop == "rest" && !it.staple }, "https://www.swiggy.com/instamart"); Shop("Licious", "Chicken", 0xB4232C, all.filter { it.shop == "meat" }, "https://www.licious.in"); Shop("FreshToHome", "Fish, usually next day", 0x0B7285, all.filter { it.shop == "fish" }, "https://www.freshtohome.com")
        Card { T("In the cupboard", 18, 700); T("Tap what has run out", 14, color = p.muted, modifier = Modifier.padding(bottom = 10.dp)); for (g in all) if (g.staple) Item(g) }
    }
    AskByVoice("“I already have onions.”", "Or: what do I still need to buy, I have the fish")
}
@Composable
private fun Shop(name: String, sub: String, c: Long, items: List<KitchenState.Grocery>, url: String) {
    if (items.isEmpty()) return
    val home = LocalHome.current; val at = LocalContext.current; val buy = items.filter { !it.have }
    Card {
        Row(Modifier.padding(bottom = 10.dp), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) { Box(Modifier.size(40.dp).background(hex(c), RoundedCornerShape(13.dp)), Alignment.Center) { Sym("bag", 22, Color.White) }; Column { T(name, 18, 700); T(sub, 14, color = pal.muted) } }
        for (g in buy + items.filter { it.have }) key(g.item) { Item(g) }
        KitchenButton(if (buy.isEmpty()) "Nothing to buy" else "Copy the list and open", if (buy.isEmpty()) "checkmark" else "arrow.up.right", Modifier.fillMaxWidth().padding(top = 12.dp), Look.Quiet, 48.dp, buy.isNotEmpty()) {
            at.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Shopping list", buy.joinToString("\n") { "${it.name} ${it.amount}" })); home.say("The list for $name is copied")
            runCatching { at.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }
        }
    }
}
@Composable
private fun Item(g: KitchenState.Grocery) {
    val k = LocalHome.current.kitchen; val p = pal; val out = g.staple && !g.have
    Rule(); Row(Modifier.fillMaxWidth().tap("${g.name}, ${g.amount}, ${if (g.have) "at home" else "to buy"}") { k.have(g, !g.have) }.heightIn(min = 56.dp), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) {
        Sym(if (g.have) "checkmark.circle.fill" else "circle", 26, if (g.have) p.ok else p.muted); FoodIcon(g.item, 38.dp)
        Column(Modifier.weight(1f)) { T(g.name, 15, 600, if (g.have && !g.staple) p.muted else p.ink, lines = 1); T(if (out) "Run out" else if (g.days.size > 4) "Most days" else k.state?.week.orEmpty().filter { it.date in g.days }.joinToString(", ") { it.day.say("EEE") }, 13, color = if (out) p.warn else p.muted, lines = 1) }; T(g.amount, 14, 600, p.muted)
    }
}

// Fish and cooker

@Composable
private fun Fish() {
    val k = LocalHome.current.kitchen; val p = pal
    Card { T("Omega-3 (EPA and DHA), mg in 100 g, raw", 14, 600, p.muted, Modifier.padding(bottom = 6.dp))
        for (f in k.book?.fish.orEmpty()) { Rule(); Column(Modifier.padding(vertical = 11.dp).semantics(true) {}, Arrangement.spacedBy(7.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { FishDrawing(f.id, 96.dp); Column(Modifier.weight(1f)) { T(f.name, 16, 700, lines = 1); T(f.english, 14, color = p.muted, lines = 1) }; Column(horizontalAlignment = Alignment.End) { T("%,d".format(f.omega3), 17, 700, digits = true); T("${f.protein} g protein", 13, color = p.muted) } }
            Meter(f.omega3 / 1100f, if (f.omega3 >= 900) across(0xFFC14D, 0xFF7A3D) else across(0x7FE0B4, 0x36B58F), height = 12.dp); T(f.verdict, 14, color = p.muted) } } }
    Cards {
        Note("Surmai once covers a week", "The usual target is 250 mg a day. 200 g of surmai gives about that for all seven.", true); Note("Mercury: keep surmai weekly", "Big hunting fish hold more, so ask for a smaller one. I found no Indian test figures.")
        Note("Good to know", "June to mid-August is dear: fishing ban. Rawas, basa and tilapia have no omega-3 figure I trust.")
    }
}
@Composable private fun Note(a: String, b: String, warm: Boolean = false) = Card(fill = if (warm) pal.lights else null, ink = if (warm) pal.lightsInk else pal.ink, gap = 5.dp) { T(a, 17, 700); T(b, 15, color = if (warm) pal.lightsMuted else pal.muted) }

@Composable
private fun Cooker() {
    val k = LocalHome.current.kitchen; val p = pal; val all = k.book?.settings.orEmpty(); var words by remember { mutableStateOf("") }; var shown by remember { mutableStateOf<CookerSetting?>(null) }; val s = shown ?: all.firstOrNull()
    if (s != null) Card(fill = diagonal(0x22335F, 0x17244A), ink = Color.White, gap = 8.dp) { T(s.name, 19, 700); T("${s.function}, ${s.temp?.let { "$it °C" } ?: "automatic"}, ${s.minutes.replace("-", " to ")}${if (s.minutes == "Automatic") "" else " minutes"}, ${s.water.lowercase().let { if (it == "none") "no water" else it }}", 15, 600, hex(0xC3D0F0)); CombiView(setting(s), Modifier.fillMaxWidth().padding(horizontal = 6.dp), clock = if (s.minutes == "Automatic") "Auto" else s.minutes.substringBefore("-") + ":00") }
    SearchField(words, "Search settings") { words = it }
    Card { val found = all.filter { words.isBlank() || words.trim().lowercase() in "${it.name} ${it.function}".lowercase() }
        found.forEachIndexed { i, x -> if (i > 0) Rule(); val on = x == s
            Row(Modifier.fillMaxWidth().tap("${x.name}. Shows it on the cooker", on, always = true) { shown = x }.background(if (on) p.track else Color.Transparent, RoundedCornerShape(14.dp)).heightIn(min = 66.dp).padding(horizontal = 6.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                FoodIcon(x.item, 42.dp); Column(Modifier.weight(1f)) { T(x.name, 15, 700); T(x.function, 14, 600, if (x.function != "Air Fry") p.accent else p.warn); T("Water: ${x.water.lowercase()}, ${if (x.source == "ninja") "from Ninja" else "from other cooks"}", 13, color = p.muted) }
                Column(horizontalAlignment = Alignment.End) { T(x.temp?.let { "$it °C" } ?: "Auto", 16, 700); T(if (x.minutes == "Automatic") "Automatic" else x.minutes.replace("-", " to ") + " min", 14, color = p.muted) } } }
        if (found.isEmpty()) T("Nothing by that name. Ask HomeBot for it.", 15, color = p.muted, modifier = Modifier.padding(vertical = 26.dp))
        T("“Other cooks” is people’s own timing. Ninja has no chart for Indian fish, so check early.", 14, color = p.muted, modifier = Modifier.padding(top = 12.dp)) }
    Cards {
        Half("Switch up", "steam and heat", "Combi Meals, Combi Crisp, Combi Bake, Rice/Pasta, Steam, Prove", if (p.dark) 0xD3EAF8 else 0x0C3D5C, if (p.dark) hex(0x4FB3E8, 0.2f) else hex(0xD3EAF8)); Half("Switch down", "dry heat", "Grill, Air Fry, Bake, Reheat, Slow Cook, Sear/Sauté, Pizza, Toast", if (p.dark) 0xFFE3C2 else 0x6B2E00, if (p.dark) hex(0xF2994A, 0.2f) else hex(0xFFE3C2))
        Card(gap = 11.dp) { T("Worth remembering", 17, 700); for ((i, t) in listOf("clock" to "The countdown starts after the steam, not at once", "xmark" to "Never open the door while it steams", "frying.pan" to "Sear with the door open", "thermometer.medium" to "Chicken is done at 74 °C, fish at 63 °C")) Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { Sym(i, 21, p.accent); T(t, 15) } }
    }
}
@Composable private fun Half(a: String, b: String, c: String, ink: Long, fill: Color) = Column(Modifier.fillMaxWidth().background(fill, RoundedCornerShape(22.dp)).padding(16.dp, 13.dp).semantics(true) {}, Arrangement.spacedBy(5.dp)) { Row { T(a, 16, 700, hex(ink), Modifier.weight(1f)); T(b, 14, 600, hex(ink)) }; T(c, 14, 500, hex(ink)) }
/** The drawing for a row of the table: crisp things on the tray over water, one-pot meals over rice. */
private fun setting(s: CookerSetting): Recipe.Cooker {
    val up = s.function != "Air Fry"; val food = mapOf("thigh" to "chicken", "breast" to "lemon chicken", "drumsticks" to "chicken", "rice" to "chicken", "surmai" to "surmai", "salmon" to "surmai", "prawns" to "prawns", "broccoli" to "broccoli")[s.item] ?: ""; val one = !up || s.item == "whole-chicken"
    val bottom = if (one) "crisper " + (mapOf("whole-chicken" to "roast", "surmai" to "surmai", "bangda" to "bangda")[s.item] ?: "chicken") else if (s.function == "Combi Crisp") "water" else "rice"
    return Recipe.Cooker(up, s.function, s.temp, level1 = if (s.item == "prawns") "" else bottom, level2 = if (one && s.item != "prawns" || s.function == "Rice/Pasta") "" else food, source = s.source)
}
