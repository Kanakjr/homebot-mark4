package dev.homebot.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.*
import dev.homebot.app.home.HomeStore
import dev.homebot.app.home.Server
import dev.homebot.app.pages.Nav
import dev.homebot.app.pages.Page
import dev.homebot.app.pages.Root
import dev.homebot.app.talk.Talk
import dev.homebot.app.ui.*

class MainActivity : ComponentActivity() {
    private val home: HomeStore get() = (application as App).home
    private val nav by lazy { Nav(home.vault!!.prefs) }
    private val talk by lazy { Talk(application, home) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (BuildConfig.OVER_LOCK) { setShowWhenLocked(true); setTurnScreenOn(true) }
        read(intent, first = state == null)
        setContent {
            val system = isSystemInDarkTheme(); val dark = nav.theme == "dark" || (nav.theme == "auto" && system)
            LaunchedEffect(dark) {
                val clear = android.graphics.Color.TRANSPARENT
                val s = if (dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
                enableEdgeToEdge(s, s); window.isNavigationBarContrastEnforced = false
            }
            val p = if (dark) Palette.Night else Palette.Day
            CompositionLocalProvider(LocalPalette provides p, LocalInk provides p.ink, LocalHome provides home) { Root(nav, talk) }
        }
    }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); read(i, first = false) }
    override fun onStart() { super.onStart(); (application as App).visible = true; CookAlarm.clear(this); home.resume() }
    override fun onStop() { super.onStop(); (application as App).visible = false; if (!isChangingConfigurations) { talk.close(); home.background() } }

    /** A testing build can be told what to show: `am start … --es page music --es theme dark --ez demo true`. */
    private fun read(i: Intent?, first: Boolean) {
        if (BuildConfig.TESTING && i != null) {
            i.getStringExtra("theme")?.let { nav.pick(it) }
            i.getStringExtra("page")?.let { n -> Page.entries.firstOrNull { it.name.equals(n, true) }?.let(nav::jump) }
            nav.option = i.getStringExtra("option")
            nav.resting = i.getBooleanExtra("rest", false); nav.welcoming = i.getBooleanExtra("welcome", false); nav.all = i.getBooleanExtra("all", false)
            i.getStringExtra("server")?.let { a -> Server.parse(a)?.let { home.connect(Server(it, i.getStringExtra("key") ?: "test-key")) }; return }
            if (i.getBooleanExtra("demo", false)) { home.startDemo(i.getBooleanExtra("offline", false), i.getBooleanExtra("busy", false)); return }
            if (i.getBooleanExtra("setup", false)) { home.stop(); return }
            if (home.demo) { home.leaveDemo(); return }
        }
        if (first && home.link == HomeStore.Link.Setup) home.start()
        if (i?.getBooleanExtra("cook", false) == true) home.kitchen.following = true
    }
}
