package dev.homebot.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import dev.homebot.app.home.KitchenStore

/** Rings for a dish when the phone is locked or HomeBot is closed. While the app is on screen it rings by itself. */
class CookAlarm : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val app = c.applicationContext as App; val done = i.getBooleanExtra("done", true)
        if (app.visible) return
        i.getStringExtra("key")?.let(app.home.kitchen::told)
        val m = c.getSystemService(NotificationManager::class.java); channels(m)
        val open = PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java).putExtra("cook", true), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        m.notify(1, Notification.Builder(c, if (done) DONE else STEP).setSmallIcon(R.drawable.ic_cook).setContentTitle(i.getStringExtra("title")).setContentText(i.getStringExtra("text"))
            .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open).setAutoCancel(true).build())
    }

    companion object {
        private const val DONE = "cook-done"; private const val STEP = "cook-step"
        private fun channels(m: NotificationManager) {
            val alarm = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            fun make(id: String, name: String, sound: Int) = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply { setSound(RingtoneManager.getDefaultUri(sound), alarm); enableVibration(true); vibrationPattern = longArrayOf(0, 500, 250, 500, 250, 500) }
            m.createNotificationChannels(listOf(make(DONE, "Cooking: time is up", RingtoneManager.TYPE_ALARM), make(STEP, "Cooking: something goes in", RingtoneManager.TYPE_NOTIFICATION)))
        }
        private fun pending(c: Context, done: Boolean, fill: Intent.() -> Unit = {}) = PendingIntent.getBroadcast(c, if (done) 1 else 2, Intent(c, CookAlarm::class.java).putExtra("done", done).apply(fill), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        /** Sets both alarms to what the kitchen says now, or takes them away. */
        fun set(c: Context, k: KitchenStore) {
            val a = c.getSystemService(AlarmManager::class.java); val dish = k.cooking?.title ?: ""
            for (done in listOf(true, false)) {
                val b = k.bell(done)
                if (b == null || !a.canScheduleExactAlarms()) a.cancel(pending(c, done))
                else a.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, b.at, pending(c, done) { putExtra("key", b.key).putExtra("title", if (done) "Time is up: $dish" else dish).putExtra("text", b.text) })
            }
        }
        fun clear(c: Context) = c.getSystemService(NotificationManager::class.java).cancel(1)
    }
}
