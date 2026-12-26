package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/** What the AI behind HomeBot costs, from its own records. */
@Immutable @Serializable
data class CostReport(val total: Double, val today: Double, val previous: Double? = null, val since: Double? = null, val unpriced: Int = 0, val days: List<Day>, val features: List<Part>, val models: List<Part> = emptyList(),
                      val local: List<Part> = emptyList(), val kinds: Map<String, Double> = emptyMap()) {
    @Immutable @Serializable data class Day(val day: String, val usd: Double, val features: Map<String, Double> = emptyMap())
    @Immutable @Serializable data class Part(val id: String, val usd: Double, val calls: Int = 0, val seconds: Double = 0.0, val tokens: Int = 0, val unpriced: Int = 0)
}
object CostPart {
    val order = listOf("ipad_talk", "desk_talk", "chat", "voice_note", "photo_video", "other")
    // HomeBot files talks on the iPad and on this phone under one name.
    fun name(id: String) = mapOf("ipad_talk" to "Talks in the app", "desk_talk" to "Desk assistant", "chat" to "Chat with Gemini", "voice_note" to "Telegram voice notes", "photo_video" to "Photo videos")[id] ?: "Other"
    fun colour(id: String) = mapOf("ipad_talk" to 0x7A5CFFL, "desk_talk" to 0x2C8CF0L, "chat" to 0x1FB89AL, "voice_note" to 0xFF9A3DL, "photo_video" to 0xE85A9BL)[id] ?: 0x8A93A8L
}
/** Dollars, with enough digits for small amounts. */
fun dollars(v: Double) = if (v > 0 && v < 0.005) "<$0.01" else "$" + v.digits(2)
fun costSource(range: String) = Source.of(Ask.of(CostReport.serializer(), "/api/costs", mapOf("range" to range), seconds = 25)) { Demo.costs(range) }
