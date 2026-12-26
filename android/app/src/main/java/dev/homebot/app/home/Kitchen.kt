package dev.homebot.app.home

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import java.time.LocalDate
import kotlin.math.ceil
import kotlin.math.max

/** Recipes, fish and cooker settings. HomeBot has them; the app carries a copy for the sample home. */
@Immutable @Serializable data class KitchenBook(val recipes: List<Recipe>, val fish: List<FishFact>, val settings: List<CookerSetting>)
@Immutable @Serializable data class FishFact(val id: String, val name: String, val english: String, val omega3: Int, val protein: Int, val verdict: String)
@Immutable @Serializable data class CookerSetting(val item: String, val name: String, val function: String, val temp: Int? = null, val minutes: String = "", val water: String = "", val source: String = "")

@Immutable @Serializable
data class Recipe(val id: String, val title: String, val meal: String, val kind: String, val serves: Int, val minutes: Int, val kcal: Int, val protein: Double, val satfat: Double, val art: Art, val cooker: Cooker? = null, val heat: String? = null,
                  val ingredients: List<Ingredient>, val spices: List<String>, val steps: List<CookStep>, val pan: List<CookStep>? = null, val done: String = "") {
    @Immutable @Serializable data class Art(val base: String, val protein: String, val veg: String)
    @Immutable @Serializable data class Cooker(val up: Boolean, val function: String, val temp: Int? = null, val minutes: Int? = null, val range: String? = null, val steam: String? = null, val water: Int? = null, val level1: String = "", val level2: String = "", val source: String = "", val note: String? = null)
    @Immutable @Serializable data class Ingredient(val item: String, val text: String, val grams: Double = 0.0)

    fun cookMinutes(k: KitchenStore): Int? = cooker?.minutes?.let { k.state?.mine?.get(id) ?: it }
    val tool get() = if (cooker == null) "Pan" else "Combi"
    val toolIcon get() = if (cooker == null) "frying.pan" else "oven"
    val short get() = "$minutes min, ${protein.toInt()} g protein"
    fun pills(k: KitchenStore): List<Triple<String, String, String>> {
        val c = cooker ?: return listOf(Triple("frying.pan", "Pan", "On the hob"), Triple("flame", (heat ?: "medium").capital(), "Heat"), Triple("clock", "$minutes min", "In all"), Triple("person.2", "$serves", "Serves"))
        return listOf(Triple("switch.2", if (c.up) "Up" else "Down", "Switch"), Triple("thermometer.medium", c.temp?.let { "$it °C" } ?: "Automatic", c.function), Triple("clock", cookMinutes(k)?.let { "$it min" } ?: "Automatic", "Cook"), Triple("drop", c.water?.let { "$it ml" } ?: "None", "Water"))
    }
    val steamLine: String? get() = cooker?.takeIf { it.up }?.let { c -> "${c.function} steams for ${c.steam?.replace("-", " to ") ?: "a few"} minutes first${if (c.minutes == null) "" else ", then the countdown starts"}. Keep the door shut." }
}
/** `pan` says what the pan looks like by now: bench, base or full. */
@Immutable @Serializable
data class CookStep(val kind: String, val title: String, val text: String = "", val points: List<String> = emptyList(), val minutes: Double? = null, val at: At? = null, val pan: String? = null) { @Immutable @Serializable data class At(val left: Double, val text: String) }

/** What changes: the coming week, the list, and what is on the stove. HomeBot decides; the voice reads the same. */
@Immutable @Serializable
data class KitchenState(val week: List<Day>, val groceries: List<Grocery>, val mine: Map<String, Int> = emptyMap(), val cook: Cook? = null) {
    @Immutable @Serializable data class Day(val date: String, val recipe: String) { val day: LocalDate get() = runCatching { LocalDate.parse(date) }.getOrDefault(LocalDate.now()) }
    @Immutable @Serializable data class Grocery(val item: String, val name: String, val shop: String, val amount: String = "", val days: List<String> = emptyList(), val staple: Boolean = false, val have: Boolean = false)
    @Immutable @Serializable data class Cook(val recipe: String, val pan: Boolean = false, val step: Int = 0, val left: Double? = null, val added: Double = 0.0, val steps: List<CookStep>) { val now get() = steps[step.coerceIn(0, steps.size - 1)] }
}

@Stable
class KitchenStore(private val home: HomeStore) {
    enum class Tab(val title: String) { Tonight("Tonight"), Week("Week"), Recipes("Recipes"), Groceries("Groceries"), Fish("Fish"), Cooker("Cooker") }
    var book by mutableStateOf<KitchenBook?>(null); private set
    var state by mutableStateOf<KitchenState?>(null); private set
    var problem by mutableStateOf<String?>(null); private set
    var seen by mutableLongStateOf(nowMs()); private set          // when `state` came, so a countdown runs on between answers
    var tab by mutableStateOf(Tab.Tonight)
    var open by mutableStateOf<String?>(null)
    var pan by mutableStateOf(false)
    var following by mutableStateOf(false)                        // the cook screen is showing
    private var kept by mutableStateOf(false)                     // the longer time of this cook was kept
    private var turn = 0
    private var sending = 0                                       // a refresh must not undo what is still on its way
    private var bookFresh = false
    private val rung = HashSet<String>()

    fun recipe(id: String?): Recipe? = book?.recipes?.firstOrNull { it.id == id }
    val today get() = state?.week?.firstOrNull()
    val tonight get() = recipe(today?.recipe)
    val cooking get() = recipe(state?.cook?.recipe)
    val toBuy get() = state?.groceries?.filter { !it.have }.orEmpty()

    fun left(now: Long): Double? = state?.cook?.left?.let { max(0.0, it - (now - seen) / 1000.0) }
    /** "Steam", "12 min" or "On", for the menu. */
    fun word(now: Long = nowMs()): String? {
        val c = state?.cook ?: return null
        if (c.now.kind == "steam") return "Steam"
        return left(now)?.let { if (it > 0) "${ceil(it / 60).toInt()} min" else "Ready" } ?: "On"
    }

    // Talking to HomeBot

    suspend fun load() {
        if (home.demo || home.frozen || home.client == null) return
        val r = attempt {
            readBook()
            val mine = turn; val got = home.get(Asks.kitchen)
            if (mine == turn && sending == 0) take(got)
        }
        if (r.lost(404)) problem = "HomeBot needs its update before it can show the kitchen." else if (r.isFailure && state == null) problem = "HomeBot did not send the kitchen. Trying again shortly."
    }
    private suspend fun readBook() { if (bookFresh) return; val got = home.get(Asks.book); if (book != got) book = got; bookFresh = true }
    /** Read ahead of a visit. A cook is left out unless one is already on screen: nothing would keep its countdown true. */
    suspend fun warm() {
        if (home.demo || home.frozen || home.client == null) return
        val mine = turn
        val got = attempt { readBook(); home.get(Asks.kitchen) }.getOrNull() ?: return
        if (mine == turn && sending == 0) take(if (state?.cook == null) got.copy(cook = null) else got)
    }
    /** What was last seen. Never a cook or a day gone by: both would be shown as if they were now. */
    fun restore(b: KitchenBook?, s: KitchenState?) {
        if (book == null) book = b
        if (state != null || s == null) return
        val today = LocalDate.now().toString()
        val week = s.week.filter { it.date >= today }
        if (week.isNotEmpty()) { state = s.copy(cook = null, week = week); seen = nowMs() }
    }
    /** The minutes this cook needed, to keep for next time. Offered once: what was kept already holds the added minutes. */
    fun longer(r: Recipe): Int? { val c = state?.cook ?: return null; return if (c.pan || c.added <= 0 || kept) null else r.cookMinutes(this)?.plus(c.added.toInt()) }
    /** What HomeBot really has, after something failed. */
    private suspend fun reload() { sending--; load(); sending++ }
    private fun take(s: KitchenState) { state = s; seen = nowMs(); problem = null; if (s.cook == null) { following = false; kept = false; rung.clear() } }

    fun start(r: Recipe, pan: Boolean = false) = send("The recipe did not start", "/api/kitchen/cook", mapOf("action" to "start", "recipe" to r.id, "pan" to pan), { begin(r, pan) }) { following = true; kept = false }
    fun cook(action: String, minutes: Double? = null, step: Int? = null) =
        send("That did not reach HomeBot", "/api/kitchen/cook", buildMap { put("action", action); minutes?.let { put("minutes", it) }; step?.let { put("step", it) } }, { pretend(action, minutes, step) })
    fun plan(day: KitchenState.Day, recipe: Recipe?) = send("The dinner was not changed", "/api/kitchen/day", mapOf("date" to day.date, "recipe" to recipe?.id), {
        val s = state; val now = recipe(day.recipe)
        if (s != null && now != null) {
            val all = book!!.recipes.filter { it.kind == now.kind && it.meal == "dinner" }
            val new = recipe ?: all[(all.indexOf(now) + 1) % all.size]
            state = s.copy(week = s.week.map { if (it.date == day.date) it.copy(recipe = new.id) else it })
        }
    })
    /** Two dinners change places. */
    fun swap(a: KitchenState.Day, b: KitchenState.Day) {
        val s = state; val c = home.client
        if (home.frozen || a == b || s == null) return
        state = s.copy(week = s.week.map { if (it.date == a.date) it.copy(recipe = b.recipe) else if (it.date == b.date) it.copy(recipe = a.recipe) else it })
        if (home.demo || c == null) return
        val mine = ++turn; sending++
        home.scope.launch {
            try {
                attempt {
                    c.post("/api/kitchen/day", json("date" to a.date, "recipe" to b.recipe))
                    val data = c.post("/api/kitchen/day", json("date" to b.date, "recipe" to a.recipe)); val got = plainJson.read(KitchenState.serializer(), data)
                    if (mine == turn && home.client?.server == c.server) { take(got); home.keep(data, Asks.kitchen) }
                }.onFailure { home.say("The dinners were not swapped"); reload() }
            } finally { sending-- }
        }
    }
    fun have(g: KitchenState.Grocery, have: Boolean) {
        if (home.frozen) return
        state = state?.let { s -> s.copy(groceries = s.groceries.map { if (it.item == g.item) it.copy(have = have) else it }) } // at once: ticking a list must not lag
        send("The list was not changed", "/api/kitchen/have", mapOf("item" to g.item, "have" to have), {})
    }
    fun keep(r: Recipe, minutes: Int?, asCooked: Boolean = false) =
        send("The time was not kept", "/api/kitchen/minutes", mapOf("recipe" to r.id, "minutes" to minutes), { state = state?.let { it.copy(mine = if (minutes == null) it.mine - r.id else it.mine + (r.id to minutes)) } }) {
            if (asCooked) kept = true
            home.say(minutes?.let { "$it minutes next time" } ?: "Back to the recipe’s own time")
        }

    private fun send(failed: String, path: String, body: Map<String, Any?>, demo: () -> Unit, then: () -> Unit = {}) {
        if (home.frozen) return
        val c = home.client
        if (home.demo || c == null) { demo(); seen = nowMs(); then(); return }
        val mine = ++turn; sending++
        home.scope.launch {
            try {
                attempt {
                    val data = c.post(path, json(*body.toList().toTypedArray())); val got = plainJson.read(KitchenState.serializer(), data)
                    if (mine == turn && home.client?.server == c.server) { take(got); home.keep(data, Asks.kitchen); then() }
                }.onFailure { home.say(it.words() ?: failed); reload() }
            } finally { sending-- }
        }
    }

    /** Whether to ring: once when a countdown ends (true), and once when something has to go in (false). */
    fun rings(now: Long): Boolean? {
        val c = state?.cook ?: return null; val left = left(now) ?: return null; val key = "${c.recipe}${c.step}+${c.added}"
        if (left <= 0) return if (rung.add(key)) true else null
        val at = c.now.at
        return if (at != null && left <= at.left * 60 && left > at.left * 60 - 20 && rung.add(key + "at")) false else null
    }

    /** Already rung by the phone itself. */
    fun told(key: String) { rung.add(key) }
    class Bell(val at: Long, val key: String, val text: String)
    /** When the phone has to ring for this step: at its end, or when something goes in. */
    fun bell(done: Boolean): Bell? {
        val c = state?.cook ?: return null; val left = c.left ?: return null; val key = "${c.recipe}${c.step}+${c.added}"; val more = if (done) 0.0 else (c.now.at ?: return null).left * 60
        val at = seen + ((left - more) * 1000).toLong(); return if (at <= nowMs()) null else Bell(at, if (done) key else key + "at", if (done) "Check it now." else c.now.at?.text ?: c.now.text)
    }

    // The sample home

    fun sample() {
        val b = Demo.book ?: return
        book = b; bookFresh = true; problem = null
        val days = listOf("tandoori-chicken-turmeric-rice", "surmai-lemon-rice", "moong-khichdi", "kheema-matar", "rava-bangda", "lighter-butter-chicken", "sunday-roast-chicken").mapIndexed { i, r -> KitchenState.Day(LocalDate.now().plusDays(i.toLong()).toString(), r) }
        fun g(item: String, name: String, shop: String, amount: String, on: List<Int>, staple: Boolean = false, have: Boolean = false) = KitchenState.Grocery(item, name, shop, amount, on.map { days[it].date }, staple, have)
        state = KitchenState(days, listOf(
            g("whole-chicken", "Whole chicken", "meat", "2 kg", listOf(6)), g("mince", "Chicken mince", "meat", "400 g", listOf(3)), g("thigh", "Boneless thigh", "meat", "920 g", listOf(0, 5), have = true),
            g("bangda", "Bangda, cleaned", "fish", "200 g", listOf(4)), g("surmai", "Surmai", "fish", "300 g", listOf(1)),
            g("onion", "Onions", "rest", "7", listOf(0, 3, 4, 5), have = true), g("tomato", "Tomatoes", "rest", "8", listOf(3, 4, 5)), g("capsicum", "Capsicum", "rest", "1", listOf(0), have = true), g("cucumber", "Cucumber", "rest", "1", listOf(0)), g("carrot", "Carrots", "rest", "1", listOf(2)),
            g("beans", "French beans", "rest", "200 g", listOf(1)), g("peas", "Peas", "rest", "230 g", listOf(2, 3)), g("potato", "Potatoes", "rest", "400 g", listOf(6)), g("curd", "Thick curd", "rest", "360 g", listOf(0, 2, 5), have = true), g("bread", "Wholegrain bread", "rest", "180 g", listOf(3)),
            g("rice", "Basmati rice", "rest", "500 g", listOf(0, 1, 2), true, true), g("moong-dal", "Moong dal", "rest", "100 g", listOf(2), true, true), g("oil", "Cooking oil", "rest", "60 g", listOf(0, 1, 3, 4, 5, 6), true, true), g("rava", "Rava", "rest", "30 g", listOf(4), true, true),
            g("cashews", "Cashews", "rest", "30 g", listOf(5), true)))
        seen = nowMs()
    }
    private fun begin(r: Recipe, pan: Boolean) { state = state?.copy(cook = KitchenState.Cook(r.id, pan, 0, null, 0.0, if (pan) r.pan ?: r.steps else r.steps)) }
    private fun pretend(action: String, minutes: Double?, step: Int?) {
        val c = state?.cook ?: return; val now = left(nowMs())
        fun end() { state = state?.copy(cook = null); following = false }
        val new = when (action) {
            "more" -> c.copy(left = (now ?: 0.0) + (minutes ?: 0.0) * 60, added = c.added + (minutes ?: 0.0))
            "timer" -> c.copy(left = c.now.minutes?.times(60))
            "finish", "stop" -> return end()
            else -> { val to = step ?: (c.step + if (action == "back") -1 else 1); if (to >= c.steps.size) return end(); c.copy(step = max(0, to)).let { it.copy(left = if (it.now.kind == "cook") it.now.minutes?.times(60) else null) } }
        }
        state = state?.copy(cook = new)
    }
    fun sampleTonight(id: String) { state = state?.let { it.copy(week = it.week.mapIndexed { i, d -> if (i == 0) d.copy(recipe = id) else d }) } }
    fun pretendLeft(s: Double) { state = state?.let { it.copy(cook = it.cook?.copy(left = s)) }; seen = nowMs() }
}
