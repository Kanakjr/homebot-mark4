package dev.homebot.app.home

import androidx.compose.runtime.Immutable
import dev.homebot.app.pages.Page
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * What this home has: which lamps, plugs, sensors, cameras and other parts. HomeBot owns it (GET /api/home-layout).
 * The app shows only what is in here. `sample` is the sample home, and stands in for a HomeBot too old to say.
 */
@Immutable @Serializable
data class HomeLayout(val room: String, val lamps: List<Lamp>, val purifier: String? = null, val plugs: List<Plug>, val sensors: Map<String, String>, val cameras: List<Camera>, val parts: List<String>) {
    /** `locked`: nothing may switch it off. */
    @Immutable @Serializable data class Plug(@SerialName("entity_id") val entity: String, val name: String, @SerialName("protected") val locked: Boolean)
    @Immutable @Serializable data class Camera(val kind: String, @SerialName("entity_id") val entity: String, val stream: String, val name: String)

    fun has(part: String) = part in parts
    val roomCamera get() = cameras.firstOrNull { it.kind == "room" }
    val printerCamera get() = cameras.firstOrNull { it.kind == "printer" }
    /** "Desk and Workstation" */
    val plugNames get() = plugs.map { it.name }.spoken()
    /** Something to ask that this home can do. */
    val example get() = lamps.firstOrNull { it.dims }?.let { "Dim the ${it.name.lowercase()} lamp" } ?: "What can you do?"
    val talkExamples get() = listOfNotNull(example, "How much power this week?".takeIf { plugs.isNotEmpty() }, "What should I watch tonight?".takeIf { has("cinema") })
    val timerExamples get() = (if (lamps.isEmpty()) emptyList() else listOf("Lights off every night at 11 pm", "Fade the lights out over 20 minutes", "Wake me with light at 7 am", "${lamps[0].name} on for 30 minutes")) +
        if (has("printer")) listOf("Tell me when the print finishes") else emptyList()
    /** Whether a day has anything to draw, and anything to count. */
    val hasDay get() = lamps.isNotEmpty() || "door" in sensors || purifier != null || has("music")
    val hasTotals get() = lamps.isNotEmpty() || "door" in sensors || purifier != null || plugs.isNotEmpty()

    /** The pages worth showing, in the order of the menu. */
    val pages: List<Page> get() = Page.entries.filter {
        when (it) {
            Page.Home, Page.Today, Page.Kitchen, Page.Routines, Page.System -> true
            Page.Lights -> lamps.isNotEmpty()
            Page.Air -> purifier != null
            Page.Power -> plugs.isNotEmpty()
            Page.Camera -> roomCamera != null
            Page.Monitor, Page.Music, Page.Cinema, Page.Printer -> has(it.name.lowercase())
        }
    }

    companion object {
        val nothing = HomeLayout("Room", emptyList(), null, emptyList(), emptyMap(), emptyList(), emptyList())
        val sample = HomeLayout("Bedroom", listOf(Lamp.Bedside, Lamp.Table, Lamp.Corner), "fan.air_purifier",
            listOf(Plug("switch.desk", "Desk", true), Plug("switch.workstation", "Workstation", true)),
            mapOf("temperature" to "sensor.room_temperature", "door" to "binary_sensor.room_door", "motion" to "binary_sensor.bathroom_sensor"),
            listOf(Camera("room", "camera.bedroom_camera", "bedroom_camera_hd", "Bedroom Cam"), Camera("printer", "camera.printer", "camera.printer", "3D Printer Cam")),
            listOf("printer", "wifi", "monitor", "music", "downloads", "cinema"))
    }
}
