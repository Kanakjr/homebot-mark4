package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import dev.homebot.app.ui.hex
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * What a lamp is showing: one of HomeBot's choices, or a colour that is none of them (set by voice, say),
 * with what the lamp reports for it, if it says.
 */
sealed interface LampColour {
    data class Choice(val id: String) : LampColour
    data class Other(val rgb: List<Int>?) : LampColour
    /**
     * Whether this report is what was wished for. A lamp can report a colour a shade off, or dimmer, than the
     * one it was given. A colour we never knew is never sent, so anything the lamp says will do.
     */
    fun looksLike(wished: LampColour): Boolean {
        if (wished == Other(null)) return true
        if (this !is Other || wished !is Other) return this == wished
        val a = rgb?.let(ColourChoice::full); val b = wished.rgb?.let(ColourChoice::full)
        return if (a == null || b == null) this == wished else ColourChoice.distance(a, b) <= 24
    }
}

/**
 * A colour to pick. HomeBot owns the list (GET /api/colours); `builtIn` is a copy of it for the sample home,
 * for offline and for a HomeBot too old to say. A pair gives each lamp its own colour.
 */
@Immutable @Serializable
data class ColourChoice(val id: String, val name: String, val kind: String = "", val lamps: List<Look>) {
    /** What one lamp shows for a choice: a white in kelvin, or a colour. `swatch` is for the screen only. */
    @Immutable @Serializable
    data class Look(@SerialName("entity_id") val entity: String, val kelvin: Int? = null, val rgb: List<Int>? = null, val swatch: String) {
        val colour: Color get() = hex(swatch.drop(1).toLongOrNull(16) ?: 0xC9CCD6)
    }
    /** A lamp on a plug has no colour of its own, so it borrows the first lamp's. */
    fun look(lamp: Lamp): Look? = lamps.firstOrNull { it.entity == lamp.entity } ?: if (lamp.dims) null else lamps.firstOrNull()
    /** Colour and warm light switch the accent lamp off (HomeBot does the same by itself). */
    val quietsCorner get() = lamps.any { it.rgb != null || (it.kelvin ?: 9999) <= 2700 }

    companion object {
        fun distance(a: List<Int>, b: List<Int>) = a.zip(b) { x, y -> abs(x - y) }.maxOrNull() ?: 255
        /** The same colour at full strength, or null for black or a broken reading. */
        fun full(rgb: List<Int>): List<Int>? {
            if (rgb.size != 3) return null
            val top = rgb.max().takeIf { it > 0 } ?: return null
            return rgb.map { (max(0, it) * 255.0 / top).roundToInt() }
        }
        val builtIn: List<ColourChoice> = run {
            val t = Lamp.Table.entity; val b = Lamp.Bedside.entity
            fun white(n: String, k: Int, s: String) = ColourChoice(n.lowercase(), n, "white", listOf(Look(t, k, null, s), Look(b, k, null, s)))
            fun pair(n: String, x: List<Int>, y: List<Int>, sx: String, sy: String) = ColourChoice(n.lowercase(), n, "colour", listOf(Look(t, null, x, sx), Look(b, null, y, sy)))
            listOf(white("Candle", 2200, "#FF9434"), white("Warm", 2700, "#FFB760"), white("White", 4000, "#FFDCAE"), white("Daylight", 6500, "#D3E2FF"),
                pair("Ember", listOf(255, 25, 0), listOf(255, 106, 16), "#FF2A12", "#FF6A10"),
                pair("Sunset", listOf(255, 106, 0), listOf(255, 46, 122), "#FF7A1A", "#FF2E7A"),
                pair("Rose", listOf(255, 0, 92), listOf(255, 122, 176), "#FF2E7A", "#FF7AB0"),
                pair("Violet", listOf(122, 0, 255), listOf(74, 92, 255), "#9A3CFF", "#4A5CFF"),
                pair("Ocean", listOf(0, 87, 255), listOf(24, 225, 255), "#1E6BFF", "#17D4F0"),
                pair("Forest", listOf(0, 255, 100), listOf(25, 255, 223), "#1FD968", "#14C9B0"))
        }
    }
}

@Serializable data class ColoursReply(val colours: List<ColourChoice>)

fun List<ColourChoice>.look(c: LampColour, lamp: Lamp): ColourChoice.Look? = (c as? LampColour.Choice)?.let { w -> firstOrNull { it.id == w.id }?.look(lamp) }
/** Whether this is coloured light rather than a white. */
fun List<ColourChoice>.isColour(c: LampColour, lamp: Lamp) = c is LampColour.Other || look(c, lamp)?.rgb != null
/** The white actually sent: lamps differ in how warm they can go. */
fun List<ColourChoice>.kelvin(c: LampColour, lamp: Lamp, range: IntRange): Int? = look(c, lamp)?.kelvin?.coerceIn(range)
/** The nearest named white for a white the lamp reports. */
fun List<ColourChoice>.nearest(k: Double, lamp: Lamp, range: IntRange): LampColour =
    mapNotNull { c -> kelvin(LampColour.Choice(c.id), lamp, range)?.let { c.id to abs(it - k) } }.minByOrNull { it.second }?.let { LampColour.Choice(it.first) } ?: LampColour.Other(null)
/** The named colour closest to the one the lamp reports, if any is close enough to call it that. */
fun List<ColourChoice>.nearest(rgb: List<Int>?, lamp: Lamp): LampColour {
    val full = rgb?.let(ColourChoice::full) ?: return LampColour.Other(null)
    val near = mapNotNull { c -> c.look(lamp)?.rgb?.let { c.id to ColourChoice.distance(it, full) } }.minByOrNull { it.second }
    return if (near == null || near.second > 24) LampColour.Other(rgb) else LampColour.Choice(near.first)
}
/** What to draw for a lamp. */
fun List<ColourChoice>.swatch(c: LampColour, lamp: Lamp): Color {
    (c as? LampColour.Other)?.rgb?.let(ColourChoice::full)?.let { return Color(it[0], it[1], it[2]) }
    return look(c, lamp)?.colour ?: hex(0xC9CCD6)
}

@Immutable data class LampState(val on: Boolean, val percent: Int, val colour: LampColour)

/** A lamp of this home. HomeBot says which there are and what each is for; the role decides how it is drawn. */
@Immutable @Serializable
data class Lamp(val role: String, @SerialName("entity_id") val entity: String, val name: String, /** False for a lamp on a smart plug, which is only on or off. */ val dims: Boolean) {
    /** The lamp HomeBot switches off for coloured and warm light. */
    val isAccent get() = role == "accent_light"
    val symbol get() = when (role) { "bedside_light" -> "lamp.table.fill"; "main_light" -> "lamp.desk.fill"; else -> "lamp.floor.fill" }
    /** Its light in the room picture, and where its label sits there as a share of the size. */
    val layer get() = when (role) { "bedside_light" -> "bed"; "main_light" -> "table"; else -> "corner" }
    val x get() = when (role) { "bedside_light" -> 0.30f; "main_light" -> 0.505f; else -> 0.82f }
    val y get() = when (role) { "bedside_light" -> 0.22f; "main_light" -> 0.10f; else -> 0.24f }

    /**
     * `coloured` settles which of the two is current when a lamp reports both a colour and a white:
     * an older HomeBot keeps the old value of whichever one is no longer in use.
     */
    fun state(e: Entity, coloured: Boolean? = null, colours: List<ColourChoice> = ColourChoice.builtIn): LampState? {
        if (!e.isAvailable) return null
        val rgb = rgb(e); val k = kelvin(e)
        val colour = when {
            !dims -> LampColour.Choice("warm")
            k != null && (coloured != true || rgb == null) -> colours.nearest(k, this, kelvinRange(e))
            else -> colours.nearest(rgb, this)
        }
        return LampState(e.on, if (dims) percent(e) else 100, colour)
    }

    companion object {
        // The sample home's.
        val Bedside = Lamp("bedside_light", "light.bedside", "Bedside", true)
        val Table = Lamp("main_light", "light.table_lamp", "Table", true)
        val Corner = Lamp("accent_light", "switch.corner_lamp", "Corner", false)

        fun kelvinRange(e: Entity): IntRange { val lo = e.number("min_color_temp_kelvin")?.toInt() ?: 2500; return lo..max(lo, e.number("max_color_temp_kelvin")?.toInt() ?: 6500) }
        /** The white and the colour a lamp reports, when they are real ones. HomeBot sends null for the one not in use. */
        fun kelvin(e: Entity): Double? = (e.number("color_temp_kelvin") ?: e.number("color_temp"))?.takeIf { it > 0 }
        fun rgb(e: Entity): List<Int>? = e.attributes["rgb_color"].list?.mapNotNull { it.number?.roundToInt() }?.takeIf { it.size == 3 }
        /** WiZ lamps report 0-255, Tapo lamps 1-100. */
        fun usesByteScale(e: Entity) = e.text("model").startsWith("WiZ")
        fun percent(e: Entity): Int { val raw = e.number("brightness") ?: 100.0; return (if (usesByteScale(e)) raw / 255 * 100 else raw).roundToInt().coerceIn(1, 100) }
        fun brightnessValue(percent: Int, byteScale: Boolean): Int { val p = percent.coerceIn(1, 100); return if (byteScale) (p / 100.0 * 255).roundToInt() else p }
    }
}

/**
 * A room mode. HomeBot owns the list (GET /api/modes) and sets the lamps itself; `builtIn` is a copy of it
 * for the sample home, for offline and for a HomeBot too old to say.
 */
@Immutable @Serializable
data class RoomMode(val id: String, val name: String, val symbol: String, val detail: String, val lamps: List<Want>, val purifier: String? = null) {
    @Immutable @Serializable
    data class Want(@SerialName("entity_id") val entity: String, val on: Boolean, val percent: Int? = null, val kelvin: Int? = null) {
        /** What the lamp should show once the mode has reached it. */
        fun state(lamp: Lamp, now: LampState, range: IntRange, colours: List<ColourChoice>): LampState =
            if (!on || !lamp.dims) now.copy(on = on)
            else LampState(true, percent ?: now.percent, kelvin?.let { colours.nearest(it.coerceIn(range).toDouble(), lamp, range) } ?: now.colour)
    }
    companion object {
        val builtIn: List<RoomMode> = run {
            fun on(l: Lamp, p: Int? = null, k: Int? = null) = Want(l.entity, true, p, k)
            fun off(l: Lamp) = Want(l.entity, false)
            val t = Lamp.Table; val b = Lamp.Bedside; val c = Lamp.Corner
            listOf(RoomMode("bright", "Bright", "sun.max", "Everything on, warm white", listOf(on(t, 100, 2700), on(b, 100, 2700), on(c))),
                RoomMode("study", "Study", "book", "Table full, bedside 40%, corner on", listOf(on(t, 100, 2700), on(b, 40, 2700), on(c)), "silent"),
                RoomMode("relax", "Relax", "flame", "Low candle light, corner off", listOf(on(t, 40, 2200), on(b, 30, 2200), off(c))),
                RoomMode("movie", "Movie", "play.rectangle", "Bedside 10%, the rest off", listOf(off(t), on(b, 10, 2200), off(c)), "silent"),
                RoomMode("goodnight", "Goodnight", "moon", "All lamps off", listOf(off(t), off(b), off(c)), "silent"))
        }
    }
}
@Serializable data class ModesReply(val modes: List<RoomMode>)
/** What HomeBot says after setting a mode. `failed` holds the names of what did not change. */
@Serializable data class ModeReply(val status: String, val failed: List<String> = emptyList(), val active: String? = null)
