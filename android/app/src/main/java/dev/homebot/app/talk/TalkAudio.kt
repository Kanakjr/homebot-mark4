package dev.homebot.app.talk

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.*
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Handler
import android.os.Looper
import java.util.concurrent.LinkedBlockingQueue
import kotlin.math.max

interface TalkSound {
    /** Starts the microphone; the answer says what is wrong, if anything. Speech still plays without it. */
    fun start(mic: (ByteArray) -> Unit): String?
    fun play(pcm: ByteArray)
    fun hush()
    fun stop()
    /** Seconds of speech still to come. */
    val pending: Double
    val voiceLevel: Float
}

/**
 * Microphone in and speech out as in a phone call, so that the phone takes the assistant's own voice out of the
 * microphone. That is what lets you talk over her. All calls come from the main thread; the two threads here only read and write sound.
 */
class TalkAudio(private val context: Context) : TalkSound {
    private val am = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private class Out(val track: AudioTrack) { val queue = LinkedBlockingQueue<ByteArray>(); @Volatile var alive = true; @Volatile var turn = 0 }
    private var out: Out? = null
    private var record: AudioRecord? = null
    private var effects = emptyList<android.media.audiofx.AudioEffect>()
    private var focus: AudioFocusRequest? = null
    private var framesIn = 0L                                     // given to play since the last hush
    private val levels = ArrayDeque<Pair<Long, Float>>()          // from which frame on, how loud
    private var stopped = false
    private var routes: AudioDeviceCallback? = null

    // The head only moves with what was really heard, so words and face stay with the voice even after a gap.
    private fun head(): Long { val t = out?.track ?: return 0; return runCatching { t.playbackHeadPosition.toLong() and 0xFFFFFFFFL }.getOrDefault(0) }
    override val pending: Double get() = max(0.0, (framesIn - head()) / RATE.toDouble())
    override val voiceLevel: Float get() { val h = head(); while (levels.size > 1 && levels[1].first <= h) levels.removeFirst(); return if (framesIn > h && levels.isNotEmpty() && levels[0].first <= h) levels[0].second else 0f }

    override fun start(mic: (ByteArray) -> Unit): String? {
        stopped = false
        return try {
            if (focus == null) {
                focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE).setAudioAttributes(voice).setOnAudioFocusChangeListener({ }, main).build().also { am.requestAudioFocus(it) }
                am.mode = AudioManager.MODE_IN_COMMUNICATION
                route()
                routes = object : AudioDeviceCallback() { override fun onAudioDevicesAdded(a: Array<out AudioDeviceInfo>?) = route(); override fun onAudioDevicesRemoved(r: Array<out AudioDeviceInfo>?) = route() }.also { am.registerAudioDeviceCallback(it, main) }
            }
            if (out == null) speaker()
            if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return "The microphone is off for HomeBot. You can type meanwhile."
            if (record == null) microphone(mic)
            null
        } catch (e: Exception) { "The sound couldn’t start. Close this and try again." }
    }

    /** Headphones when there are any, else the loudspeaker; never the earpiece. */
    private fun route() {
        val all = am.availableCommunicationDevices
        val best = listOf(AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
            .firstNotNullOfOrNull { t -> all.firstOrNull { it.type == t } } ?: return
        if (am.communicationDevice?.id != best.id) am.setCommunicationDevice(best)
    }

    private fun speaker() {
        val f = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val least = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val o = Out(AudioTrack.Builder().setAudioAttributes(voice).setAudioFormat(f).setBufferSizeInBytes(max(least, RATE / 5 * 2)).setTransferMode(AudioTrack.MODE_STREAM).build())
        o.track.setStartThresholdInFrames(RATE * 8 / 100)
        o.track.play(); out = o; framesIn = 0
        Thread({
            while (o.alive) {
                val d = o.queue.poll(120, java.util.concurrent.TimeUnit.MILLISECONDS)
                if (d == null) continue
                val turn = o.turn; var at = 0
                while (at < d.size && o.alive && o.turn == turn) { val n = o.track.write(d, at, minOf(d.size - at, 1920), AudioTrack.WRITE_BLOCKING); if (n <= 0) break; at += n }
            }
            runCatching { o.track.release() }
        }, "talk-out").apply { priority = Thread.MAX_PRIORITY; start() }
    }

    @SuppressLint("MissingPermission")
    private fun microphone(mic: (ByteArray) -> Unit) {
        val rate = 16000; val least = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val r = AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION).setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build())
            .setBufferSizeInBytes(max(least, rate / 5 * 2)).build()
        effects = listOfNotNull(if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(r.audioSessionId) else null, if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(r.audioSessionId) else null).onEach { runCatching { it.enabled = true } }
        r.startRecording(); record = r
        Thread({
            val b = ByteArray(rate / 25 * 2) // 40 ms
            while (record === r) { val n = r.read(b, 0, b.size); if (n <= 0) { if (record !== r) break; Thread.sleep(10); continue }; mic(b.copyOf(n)) }
            runCatching { r.stop() }; r.release()
        }, "talk-in").apply { priority = Thread.MAX_PRIORITY; start() }
    }

    override fun play(pcm: ByteArray) {
        val o = out ?: return; val n = pcm.size and 1.inv()
        if (n == 0) return
        if (pending <= 0) { val quiet = RATE * 8 / 100; o.queue += ByteArray(quiet * 2); levels += framesIn to 0f; framesIn += quiet } // a short cushion before a reply, so a late packet is not heard as a gap
        var i = 0
        while (i < n) { val e = minOf(n, i + 2400); levels += (framesIn + i / 2) to TalkLevel.loudness(pcm, i, e); i = e }
        framesIn += n / 2; o.queue += if (n == pcm.size) pcm else pcm.copyOf(n)
    }

    override fun hush() {
        val o = out ?: return
        o.turn++; o.queue.clear(); levels.clear()
        o.track.pause(); o.track.flush(); framesIn = 0; o.track.play() // flushing sets the head back to nothing
    }

    override fun stop() {
        if (stopped) return
        stopped = true; record = null
        effects.forEach { runCatching { it.release() } }; effects = emptyList()
        out?.let { o -> o.alive = false; o.turn++; o.queue.clear(); runCatching { o.track.pause(); o.track.flush() } }; out = null; framesIn = 0; levels.clear()
        routes?.let(am::unregisterAudioDeviceCallback); routes = null
        am.clearCommunicationDevice(); am.mode = AudioManager.MODE_NORMAL
        focus?.let(am::abandonAudioFocusRequest); focus = null // other apps' music comes back
    }

    private companion object {
        const val RATE = 24000
        val voice: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    }
}
