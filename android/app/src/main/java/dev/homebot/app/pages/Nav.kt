package dev.homebot.app.pages

import android.content.SharedPreferences
import androidx.compose.runtime.*
import dev.homebot.app.home.Speed

enum class Page(val title: String, val symbol: String) {
    Home("Home", "house"), Today("Today", "calendar.day.timeline.left"), Kitchen("Kitchen", "frying.pan"), Lights("Lights", "lamp.table"), Routines("Routines", "timer"), Air("Air", "wind"), Power("Power", "bolt"),
    Monitor("Monitor", "display"), Camera("Camera", "video"), Music("Music", "music.note"), Cinema("Cinema", "film"), Printer("Printer", "cube.transparent"), System("System", "server.rack")
}

/** Where we are. Back from any page goes Home. */
@Stable
class Nav(private val prefs: SharedPreferences) {
    var page by mutableStateOf(Page.Home); private set
    var all by mutableStateOf(false)
    var resting by mutableStateOf(false)
    var welcoming by mutableStateOf(false)
    var theme by mutableStateOf(prefs.getString("theme", null) ?: "light"); private set
    /** A small sheet over the page: a list to pick from, a volume. */
    var sheet by mutableStateOf<(@Composable () -> Unit)?>(null)
    /** For testing builds: a tab or a card to open, read once by the page it is for. */
    var option by mutableStateOf<String?>(null)
    fun go(p: Page) { all = false; sheet = null; if (p != page) { Speed.start(Speed.Wait.Page, p.name); page = p } }
    fun jump(p: Page) { page = p }
    fun pick(t: String) { theme = t; prefs.edit().putString("theme", t).apply() }
    fun take(prefix: String): String? = option?.takeIf { it.startsWith("$prefix:") }?.substringAfter(":")?.also { option = null }
}
val LocalNav = staticCompositionLocalOf<Nav> { error("no nav") }
