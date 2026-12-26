package dev.homebot.app.home

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.*

@OptIn(ExperimentalSerializationApi::class)
val plainJson = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true; isLenient = true }
@OptIn(ExperimentalSerializationApi::class)
val snakeJson = Json(plainJson) { namingStrategy = JsonNamingStrategy.SnakeCase }

// HomeBot's attributes differ per device, so they stay plain JSON and are read with these.
val JsonElement?.string: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
val JsonElement?.number: Double? get() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content?.toDoubleOrNull()?.takeIf { it.isFinite() }
val JsonElement?.bool: Boolean? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
val JsonElement?.list: List<JsonElement>? get() = this as? JsonArray
operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)
fun JsonElement?.int(): Int? = number?.toInt()

fun json(vararg p: Pair<String, Any?>): JsonObject = JsonObject(p.associate { it.first to toJson(it.second) })
fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Double -> if (v == Math.floor(v) && kotlin.math.abs(v) < 1e15) JsonPrimitive(v.toLong()) else JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is List<*> -> JsonArray(v.map(::toJson))
    is Map<*, *> -> JsonObject(v.entries.associate { it.key as String to toJson(it.value) })
    else -> error("no JSON for this")
}
fun <T> Json.read(s: KSerializer<T>, d: ByteArray): T = decodeFromString(s, String(d, Charsets.UTF_8))
