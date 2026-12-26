package dev.homebot.app.home

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.homebot.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.InetAddress
import java.net.UnknownHostException
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class Server(val origin: HttpUrl, val key: String) {
    companion object {
        /** Accepts "my-mac.local:8321" or a full address. Plain http only inside the home network. */
        fun parse(text: String): HttpUrl? {
            val raw = text.trim()
            if (raw.isEmpty()) return null
            val full = if ("://" in raw) raw else (if (isHome(raw.substringBefore(":").substringBefore("/"))) "http://" else "https://") + raw
            val u = full.toHttpUrlOrNull() ?: return null
            if (u.scheme == "http" && !isHome(u.host)) return null
            return HttpUrl.Builder().scheme(u.scheme).host(u.host).port(u.port).build()
        }
        fun isHome(host: String): Boolean {
            val h = host.lowercase()
            if (h == "localhost" || h.endsWith(".local")) return true
            val p = h.split(".").map { it.toIntOrNull() ?: return false }
            if (p.size != 4) return false
            return p[0] == 127 || p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && p[1] in 16..31)
        }
        /** For testing only: an address and key from the gitignored private.properties, used when nothing was typed in. */
        val builtIn: Server? get() = BuildConfig.TEST_KEY.takeIf { it.isNotEmpty() }?.let { k -> parse(BuildConfig.ORIGIN)?.let { Server(it, k) } }
    }
}

/** Where the address and key live. The key is encrypted with one the phone's secure hardware holds, and never enters a backup. */
class Vault(context: Context) {
    val prefs: SharedPreferences = context.getSharedPreferences("home", Context.MODE_PRIVATE)
    val address: String get() = prefs.getString("origin", null) ?: BuildConfig.ORIGIN

    fun load(): Server? {
        if (prefs.getBoolean("forgotten", false)) return null
        val origin = prefs.getString("origin", null)?.let(Server::parse) ?: return Server.builtIn
        return open(prefs.getString("key", null) ?: return Server.builtIn)?.let { Server(origin, it) }
    }
    fun save(s: Server) { prefs.edit().putString("origin", s.origin.toString()).putString("key", seal(s.key)).remove("forgotten").apply() }
    fun forget() { prefs.edit().remove("key").putBoolean("forgotten", true).apply() }

    private fun secret(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("homebot", null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("homebot", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }
    private fun seal(s: String): String = Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.ENCRYPT_MODE, secret()); Base64.encodeToString(iv + doFinal(s.toByteArray()), Base64.NO_WRAP) }
    private fun open(s: String): String? = runCatching {
        val b = Base64.decode(s, Base64.NO_WRAP)
        Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, b, 0, 12)); String(doFinal(b, 12, b.size - 12)) }
    }.getOrNull()
}

/** ".local" names come from the Mac itself and now and then go unanswered; the last address that worked is tried then. */
private object HomeDns : Dns {
    private val last = ConcurrentHashMap<String, List<InetAddress>>()
    override fun lookup(hostname: String): List<InetAddress> = try {
        Dns.SYSTEM.lookup(hostname).also { last[hostname] = it }
    } catch (e: UnknownHostException) { last[hostname] ?: throw e }
}

val http: OkHttpClient by lazy {
    OkHttpClient.Builder().dns(HomeDns).connectTimeout(6, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).writeTimeout(20, TimeUnit.SECONDS)
        .dispatcher(Dispatcher().apply { maxRequestsPerHost = 12 }).build()
}

class HomeClient(val server: Server) {
    private fun request(path: String, query: Map<String, String> = emptyMap()): Request.Builder {
        val u = server.origin.newBuilder().encodedPath(path).apply { query.toSortedMap().forEach { (k, v) -> addQueryParameter(k, v) } }.build()
        return Request.Builder().url(u).header("X-API-Key", server.key)
    }

    private suspend fun send(r: Request, seconds: Long): ByteArray {
        val (code, data) = suspendCancellableCoroutine { go ->
            val call = http.newCall(r)
            call.timeout().timeout(seconds, TimeUnit.SECONDS)
            go.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) { if (go.isActive) go.resumeWithException(HomeError.Unreachable) }
                override fun onResponse(call: Call, response: Response) {
                    val got = runCatching { response.use { it.code to it.body.bytes() } }
                    if (go.isActive) got.fold({ go.resume(it) }, { go.resumeWithException(HomeError.Unreachable) })
                }
            })
        }
        if (code == 401 || code == 403) throw HomeError.BadKey
        if (code !in 200..299) {
            if (code in setOf(400, 409, 502, 503)) runCatching { plainJson.parseToJsonElement(String(data))["detail"].string }.getOrNull()?.let { throw HomeError.Said(it) }
            throw HomeError.Server(code)
        }
        return data
    }

    suspend fun get(path: String, query: Map<String, String> = emptyMap(), seconds: Long = 8) = send(request(path, query).build(), seconds)
    suspend fun entities(): List<Entity> = get("/api/entities").let { d -> withContext(Dispatchers.Default) { Entity.all(plainJson.parseToJsonElement(String(d))) } }
    suspend fun post(path: String, body: JsonObject = JsonObject(emptyMap()), seconds: Long = 12) =
        send(request(path).post(body.toString().toRequestBody("application/json".toMediaType())).build(), seconds)
    suspend fun delete(path: String) = send(request(path).delete().build(), 8)
    /** The latest still picture of a camera. */
    suspend fun frame(camera: String) = get("/api/cameras/$camera/frame.jpeg", seconds = 5)
    /** Speech to text on the Mac at home. */
    suspend fun transcribe(m4a: ByteArray): String =
        plainJson.parseToJsonElement(String(send(request("/api/transcribe").post(m4a.toRequestBody("audio/mp4".toMediaType())).build(), 30)))["text"].string?.trim().orEmpty()
    /** Swaps connection details for live video; the picture then flows straight from the Mac. */
    suspend fun video(stream: String, offer: String): String =
        String(send(request("/api/webrtc/$stream").post(offer.toByteArray().toRequestBody("application/sdp".toMediaType())).build(), 8)).also { if (!it.startsWith("v=")) throw HomeError.Server(0) }
    suspend fun ask(text: String): String =
        plainJson.parseToJsonElement(String(post("/api/chat", json("message" to text, "session_id" to "android"), 90)))["response"].string ?: throw HomeError.Server(0)
    fun live(path: String, listener: WebSocketListener): WebSocket = http.newWebSocket(request(path).build(), listener)
}
