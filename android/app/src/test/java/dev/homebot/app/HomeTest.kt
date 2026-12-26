package dev.homebot.app

import dev.homebot.app.home.*
import dev.homebot.app.pages.Page
import dev.homebot.app.pages.colourName
import dev.homebot.app.pages.cookClock
import dev.homebot.app.printer.PrintShape
import kotlinx.serialization.builtins.*
import kotlinx.serialization.builtins.serializer
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

class HomeTest {
    private val book = File("src/main/assets/kitchen.json").readBytes()
    private val art = plainJson.read(MapSerializer(String.serializer(), ListSerializer(String.serializer())), File("src/main/assets/kitchen-art.json").readBytes())

    @Test fun addresses() {
        assertEquals("http://homebot.local:8321/", Server.parse("homebot.local:8321").toString())
        assertEquals("https://example.com/", Server.parse("example.com").toString())
        assertNull("a key never goes over plain http outside the home", Server.parse("http://example.com"))
        assertNull(Server.parse("  "))
        assertFalse(Server.isHome("172.32.0.1")); assertFalse(Server.isHome("10.example.com")); assertTrue(Server.isHome("10.1.2.3"))
    }
    @Test fun lampColours() {
        val a = LampColour.Other(listOf(255, 25, 0))
        assertTrue("dimmer, but the same colour", LampColour.Other(listOf(128, 13, 0)).looksLike(a))
        assertFalse(LampColour.Other(listOf(0, 25, 255)).looksLike(a)); assertTrue(a.looksLike(LampColour.Other(null)))
        assertNull(ColourChoice.full(listOf(0, 0, 0)))
    }
    @Test fun everyDishAndGroceryHasItsPicture() {
        val b = plainJson.read(KitchenBook.serializer(), book)
        assertEquals(28, b.recipes.size)
        for (r in b.recipes) {
            assertTrue(r.id, "dish/${r.id}" in art); for (i in r.ingredients) assertTrue(i.item, "item/${i.item}" in art)
            r.cooker?.let { c -> if (c.level1.isNotEmpty()) assertTrue(c.level1, "level1/${c.level1}" in art); if (c.level2.isNotEmpty()) assertTrue(c.level2, "level2/${c.level2}" in art) }
            if (r.cooker == null || r.pan != null) assertTrue("pan ${r.id}", "pan/${r.id}" in art)
        }
        for (f in b.fish) assertTrue(f.id, "fish/${f.id}" in art); for (s in b.settings) assertTrue(s.item, "item/${s.item}" in art)
    }
    @Test fun printShapeKeepsItsLayers() {
        val head = """{"layers":[[1,1],[2,1],[3,1]],"colours":["#0085D5"],"size":[10,10,3]}""".toByteArray()
        val ring = shortArrayOf(-500, -500, 500, -500, 500, 500, -500, 500, -500, -500)
        val d = ByteBuffer.allocate(8 + head.size + 3 * 28).order(ByteOrder.LITTLE_ENDIAN).put("HBS1".toByteArray()).putInt(head.size).put(head)
        for (i in 0..2) { d.putShort(i.toShort()).put(0).put(0).putShort(5).putShort(42); ring.forEach { d.putShort(it) } }
        val s = PrintShape.read(d.array())!!
        assertTrue(s.count > 0 && s.count % 3 == 0); assertEquals(2f, s.height(2, 0.0), 0.01f); assertEquals(3f, s.height(99, 0.0), 0.01f); assertEquals(1.5f, s.height(0, 0.5), 0.01f)
        assertNull(PrintShape.read(byteArrayOf(1, 2, 3)))
    }
    @Test fun words() {
        assertEquals("4:05", cookClock(245.0)); assertEquals("0:01", cookClock(0.2))
        assertEquals(listOf("Black", "White", "Pink", "Blue"), listOf(0x000000L, 0xFFFFFFL, 0xF5A0C0L, 0x0086D6L).map(::colourName))
    }
    private fun layout(s: String) = plainJson.read(HomeLayout.serializer(), s.toByteArray())
    /** HomeBot's own words for the home this app was first made for, and for one with nothing in it. */
    @Test fun homeLayouts() {
        val full = layout("""{"room":"Bedroom","lamps":[{"role":"bedside_light","entity_id":"light.bedside","name":"Bedside","dims":true},{"role":"main_light","entity_id":"light.table_lamp","name":"Table","dims":true},{"role":"accent_light","entity_id":"switch.corner_lamp","name":"Corner","dims":false}],"purifier":"fan.air_purifier","plugs":[{"entity_id":"switch.desk","name":"Desk","protected":true}],"sensors":{"door":"binary_sensor.room_door"},"cameras":[{"kind":"room","entity_id":"camera.bedroom_camera","stream":"bedroom_camera_hd","name":"Bedroom Cam"}],"parts":["printer","wifi","monitor","music","downloads","cinema"]}""")
        assertEquals(HomeLayout.sample.lamps, full.lamps); assertEquals(Page.entries.toList(), full.pages); assertEquals("Dim the bedside lamp", full.example); assertTrue(full.plugs[0].locked)
        assertEquals(Page.entries.toList(), HomeLayout.sample.pages); assertEquals("Desk and Workstation", HomeLayout.sample.plugNames)
        val none = layout("""{"room":"Room","lamps":[],"purifier":null,"plugs":[],"sensors":{},"cameras":[],"parts":[]}""")
        assertEquals(HomeLayout.nothing, none); assertEquals(listOf(Page.Home, Page.Today, Page.Kitchen, Page.Routines, Page.System), none.pages); assertTrue(none.timerExamples.isEmpty())
        for (bad in listOf("{}", """{"detail":"Not Found"}""", """{"room":"Room","lamps":null,"plugs":[],"sensors":{},"cameras":[],"parts":[]}""")) assertTrue("never taken for an empty home", runCatching { layout(bad) }.isFailure)
    }
    @Test fun lampWords() {
        assertEquals(listOf("All lamps off", "One lamp on", "Two lamps on", "All three lamps on"), (0..3).map { HomeStore.lampWords(it, 3) })
        assertEquals(listOf("All lamps off", "One lamp on", "Both lamps on"), (0..2).map { HomeStore.lampWords(it, 2) }); assertNull(HomeStore.lampWords(0, 0))
    }
    /** Screens ask the layout which devices there are. Only the sample home may name them, and the few parts with one name everywhere. */
    @Test fun noScreenNamesADevice() {
        val device = Regex(""""(light|switch|fan|camera|binary_sensor|sensor|climate)\.[a-z0-9_]+"""")
        val parts = setOf("switch.2", /* an icon */ "switch.monitor", "sensor.printer_status", "switch.printer_chamber_light", "sensor.deco_connected_clients")
        val files = File("src/main/java").walk().filter { it.extension == "kt" && it.name !in setOf("Demo.kt", "HomeLayout.kt") }.toList(); assertTrue(files.size > 20)
        for (f in files) f.readLines().forEachIndexed { n, line -> if (!(f.name == "Lamps.kt" && " = Lamp(" in line) && !(f.name == "Talk.kt" && "TalkCard(\"devices\"" in line))
            for (m in device.findAll(line)) assertTrue("${f.name}:${n + 1} names ${m.value}", m.value.trim('"') in parts) }
    }
}
