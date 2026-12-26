@file:OptIn(ExperimentalTextApi::class)
package dev.homebot.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import dev.homebot.app.R

fun hex(c: Long, alpha: Float = 1f) = Color(0xFF000000 or c).let { if (alpha == 1f) it else it.copy(alpha = alpha) }
/** Mixed with a little cream (or another colour), so a bright colour suits the theme. */
fun Color.softened(share: Float, with: Long = 0xFFF1DC): Color {
    val w = hex(with)
    fun m(a: Float, b: Float) = a * (1 - share) + b * share
    return Color(m(red, w.red), m(green, w.green), m(blue, w.blue), alpha)
}

fun diagonal(vararg c: Long) = Brush.linearGradient(c.map { hex(it) }, Offset.Zero, Offset.Infinite)
fun diagonal(vararg s: Pair<Float, Long>) = Brush.linearGradient(*s.map { it.first to hex(it.second) }.toTypedArray(), start = Offset.Zero, end = Offset.Infinite)
fun across(vararg c: Long) = Brush.horizontalGradient(c.map { hex(it) })
fun down(vararg c: Long) = Brush.verticalGradient(c.map { hex(it) })

/** Bright by day; Room's navy by night. */
@Immutable
class Palette(val dark: Boolean) {
    private fun c(light: Long, night: Long) = hex(if (dark) night else light)
    val ink = c(0x14213F, 0xF3F6FF)
    val muted = c(0x566483, 0xA9B8DC)
    val track = if (dark) hex(0xA0B9FF, 0.13f) else hex(0xE9EEF8)
    val accent = c(0x2F6BFF, 0x8FB4FF)
    val ok = c(0x0B7A53, 0x6FE3B2)
    val warn = c(0xB04A00, 0xFFBE6B)
    val nav = if (dark) hex(0xA0B9FF, 0.16f) else Color.White
    val chip = if (dark) hex(0x141D3A, 0.88f) else hex(0xFFFFFF, 0.94f)
    val segment = c(0xFFFFFF, 0xEEF3FF)
    val segmentInk = hex(0x16224A)
    val ground = c(0xEEF2FB, 0x0C1430)
    /** For sheets and the bar at the bottom, which lie over other things. */
    val raised = c(0xFFFFFF, 0x1A274D)
    val card: Brush = if (dark) diagonal(0x22335F, 0x17244A) else SolidColor(Color.White)
    val selection = if (dark) diagonal(0x456FE8, 0x7A5CFF) else diagonal(0x2F6BFF, 0x7A4DFF)
    val lights = if (dark) card else diagonal(0f to 0xFFE9C4, 0.55f to 0xFFC98F, 1f to 0xFF9F7D)
    val lightsInk = if (dark) ink else hex(0x371700)
    val lightsMuted = if (dark) muted else hex(0x6A3A1C)
    val lightsTrack = if (dark) track else hex(0xFFFFFF, 0.45f)
    val air = if (dark) card else diagonal(0f to 0x2C70E0, 0.6f to 0x1C7FC0, 1f to 0x14829A)
    val airInk = if (dark) ink else Color.White
    val airMuted = if (dark) muted else hex(0xFFFFFF, 0.92f)
    val airTrack = if (dark) track else hex(0xFFFFFF, 0.24f)
    val dial = if (dark) diagonal(0x3F8CFF, 0x66E6E0) else SolidColor(Color.White)
    val bars = if (dark) down(0x6FA3FF, 0x3D63D8) else down(0x7FE0B4, 0x36B58F)
    val barNow = if (dark) down(0xFFD08A, 0xFF8F4D) else down(0xFFC14D, 0xFF7A3D)

    companion object { val Day = Palette(false); val Night = Palette(true) }
}
val LocalPalette = staticCompositionLocalOf { Palette.Day }
val pal: Palette @Composable get() = LocalPalette.current
/** The colour of words and icons, unless they say otherwise. */
val LocalInk = compositionLocalOf { Color.Black }
/** Out-of-date readings: visible, but plainly not live and not touchable. */
val LocalFrozen = compositionLocalOf { false }

/** Google Sans Flex, one file with every weight in it. */
val sans = FontFamily(listOf(400, 500, 600, 700, 800).map { w -> Font(R.font.sans, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w), FontVariation.Setting("ROND", 20f))) })

val amber = across(0xFFC46B, 0xFF8F4D)
val violet = across(0x3F7BFF, 0x7A5CFF)
val pink = across(0xE0428F, 0x7A5CFF)
val printGreen = across(0x1F9E96, 0x4FD6BE)
