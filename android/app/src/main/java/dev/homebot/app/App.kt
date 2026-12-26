package dev.homebot.app

import android.app.Application
import android.text.format.DateFormat
import dev.homebot.app.home.*
import dev.homebot.app.ui.startPictures
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** Holds the home, so that turning the phone or coming back never starts it again. */
class App : Application() {
    /** Whether the app is on screen. */
    @Volatile var visible = false
    lateinit var home: HomeStore; private set
    override fun onCreate() {
        super.onCreate()
        Speed.start(Speed.Wait.Launch, at = System.nanoTime())
        clock24 = DateFormat.is24HourFormat(this)
        Demo.context = this
        startPictures(this)
        home = HomeStore(CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate), DiskCache(filesDir.resolve("kept")), true, Vault(this))
    }
}
