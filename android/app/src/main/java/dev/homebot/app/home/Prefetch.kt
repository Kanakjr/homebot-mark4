package dev.homebot.app.home

import dev.homebot.app.pages.Page
import dev.homebot.app.ui.warmPicture
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/**
 * Fetches the other pages before anyone opens them, two at a time, skipping what is fresh.
 * Never cameras, live video, anything that asks the AI, or the speakers.
 */
suspend fun HomeStore.prefetch() {
    if (demo || link != HomeStore.Link.Live) return
    val jobs = ArrayList<suspend () -> Unit>()
    if (layout.has("music") && !isFresh(Asks.shelves.key, 1800.0)) jobs += { val was = shelvesProblem; if (!loadShelves()) shelvesProblem = was } // a problem is for the page to say
    if (layout.has("cinema") && !isFresh(Asks.cinema.key)) jobs += { val was = cinema.problem; if (!cinema.loadShelf()) cinema.problem = was }
    if (layout.has("cinema") && !isFresh(Asks.titles("all").key, 900.0)) jobs += { cinema.loadRow("all") }
    if (!isFresh(Asks.kitchen.key)) jobs += { kitchen.warm() }
    if (!isFresh(Asks.routines.key)) jobs += { loadRoutines() }
    if (layout.has("printer") && !isFresh(Asks.prints.key)) jobs += { loadPrints(shape = false) }
    for (s in listOf<Source<out Any>>(daySource(0), energySource("week"), airSource("dust", "week"), serverSource, networkSource("day"), insightSource("week"), costSource("month")))
        if (!s.asks.all { isFresh(it.key) }) jobs += { attempt { fetch(s) } }
    twoAtATime(jobs)
    twoAtATime(firstPictures.map { u -> { warmPicture(u) } })
}
private suspend fun twoAtATime(jobs: List<suspend () -> Unit>) = coroutineScope {
    val q = Channel<suspend () -> Unit>(Channel.UNLIMITED); jobs.forEach { q.trySend(it) }; q.close()
    repeat(2) { launch { for (j in q) j() } }
}
/** The pictures on the first screen of Music and Cinema, to be ready before either is opened. */
private val HomeStore.firstPictures: List<String> get() = buildList {
    shelves?.crates?.take(2)?.forEach { addAll(it.covers.filterNotNull()) }
    addAll(shelves?.tapes?.take(3).orEmpty().mapNotNull { it.art })
    cinema.shelf?.going?.firstOrNull()?.let { add(filmArt("background", it.id)); add(filmArt("logo", it.id)) }
    cinema.shelf?.episodes?.take(3)?.forEach { add(filmArt("poster", it.id)) }
    cinema.rows["all|"]?.take(6)?.forEach { add(filmArt("poster", it.id)) }
}

/** Whether a page has something real on it, for timing page switches. */
fun HomeStore.has(p: Page): Boolean = when (p) {
    Page.Today, Page.Power -> false // their charts say so themselves
    Page.Music -> shelves != null
    Page.Cinema -> cinema.shelf != null
    Page.Kitchen -> kitchen.state != null
    Page.Routines -> routines != null
    Page.Printer -> prints.isNotEmpty()
    else -> !entities.isEmpty
}
