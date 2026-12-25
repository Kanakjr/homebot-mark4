@testable import HomeBot

/// Homes that are not the sample one.
@MainActor enum TestHomes {
    nonisolated static let spot = Lamp(role: "main_light", entity: "light.reading_spot", name: "Reading spot", dims: true)
    nonisolated static let shelf = Lamp(role: "accent_light", entity: "light.shelf", name: "Shelf", dims: false)

    static func other(_ h: HomeStore) {
        let l = HomeLayout(room: "Studio", lamps: [spot, shelf], purifier: nil, plugs: [.init(entity: "switch.kettle", name: "Kettle", protected: false)],
                           sensors: ["temperature": "sensor.window_temperature", "door": "binary_sensor.front_entrance"], cameras: [], parts: [])
        let modes = RoomMode.builtIn.filter { $0.id != "study" }.map { m in
            RoomMode(id: m.id, name: m.name, symbol: m.symbol, detail: m.detail, lamps: m.lamps.compactMap { w in
                w.entity == Lamp.bedside.entity ? nil : .init(entity: w.entity == Lamp.table.entity ? spot.entity : shelf.entity, on: w.on, percent: w.percent, kelvin: w.kelvin) })
        }
        let colours = ColourChoice.builtIn.map { c in ColourChoice(id: c.id, name: c.name, kind: c.kind, lamps: c.lamps.prefix(1).map { .init(entity: spot.entity, kelvin: $0.kelvin, rgb: $0.rgb, swatch: $0.swatch) }) }
        h.pretendHome(l, [Entity(spot.entity, "on", ["brightness": .number(60), "color_temp_kelvin": .number(4000)]), Entity(shelf.entity, "on"), Entity("switch.kettle", "on", ["power": .number(12)]),
                          Entity("sensor.window_temperature", "23.4", ["unit_of_measurement": .string("°C")]), Entity("binary_sensor.front_entrance", "off")], modes: modes, colours: colours)
    }
    static func empty(_ h: HomeStore) { h.pretendHome(.nothing, [], modes: [], colours: []) }
}
