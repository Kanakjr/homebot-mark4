import SceneKit
import UIKit

/// A print in 3D: the outside lines of every layer, as HomeBot packs them (plugins/lan_bambu/shape.py).
struct PrintShape: @unchecked Sendable {
    let geometry: SCNGeometry
    let size: SIMD3<Float> // mm; z is up
    let tops: [Float]
    private let outlines: [Int: [SIMD2<Float>]] // the longest line of each layer

    /// Points for the nozzle to follow around the layer at this height.
    func outline(at height: Float) -> [SIMD2<Float>] {
        guard let layer = tops.indices.filter({ outlines[$0] != nil }).min(by: { abs(tops[$0] - height) < abs(tops[$1] - height) }), let line = outlines[layer] else { return [] }
        let step = max(1, line.count / 40)
        return stride(from: 0, to: line.count, by: step).map { line[$0] }
    }

    /// How high the print is once this layer is done.
    func height(layer: Int, fallback done: Double) -> Float {
        layer > 0 && !tops.isEmpty ? tops[min(layer, tops.count) - 1] : size.z * Float(done)
    }

    private struct Head: Decodable { let layers: [[Float]]; let colours: [String]; let size: [Float] }

    init?(_ data: Data) {
        guard data.count > 8, data.prefix(4) == Data("HBS1".utf8) else { return nil }
        let bytes = [UInt8](data)
        func u16(_ i: Int) -> Int { Int(bytes[i]) | Int(bytes[i + 1]) << 8 }
        func mm(_ i: Int) -> Float { Float(Int16(bitPattern: UInt16(u16(i)))) / 100 }
        let start = 8 + (u16(4) | u16(6) << 16)
        guard start <= bytes.count, let head = try? JSONDecoder().decode(Head.self, from: data.subdata(in: data.startIndex + 8..<data.startIndex + start)),
              head.size.count == 3, head.layers.allSatisfy({ $0.count == 2 }) else { return nil }
        let colours = head.colours.map { h -> SIMD3<Float> in
            let c = UInt32(h.dropFirst(), radix: 16) ?? 0xC8CCD4
            // Pure black would hide every edge, so it is drawn as the dark grey it looks like in a room.
            return simd_max(SIMD3(Float(c >> 16 & 255), Float(c >> 8 & 255), Float(c & 255)) / 255, SIMD3(repeating: 0.09)).linear
        }
        var place: [SIMD3<Float>] = [], normal: [SIMD3<Float>] = [], paint: [SIMD3<Float>] = [], index: [UInt32] = [], lines: [Int: [SIMD2<Float>]] = [:]
        place.reserveCapacity(bytes.count); normal.reserveCapacity(bytes.count); paint.reserveCapacity(bytes.count); index.reserveCapacity(bytes.count * 3)
        var at = start
        while at + 8 <= bytes.count {
            let layer = u16(at), tool = Int(bytes[at + 2]), flat = bytes[at + 3] == 1, count = u16(at + 4), half = Float(u16(at + 6)) / 200 * 1.3 // a little wide, so shallow slopes close up
            at += 8
            guard at + count * 4 <= bytes.count, layer < head.layers.count else { return nil }
            defer { at += count * 4 }
            guard count > 1 else { continue }
            let z = head.layers[layer][0], low = z - head.layers[layer][1], colour = tool < colours.count ? colours[tool] : SIMD3(repeating: 0.6)
            let points = (0..<count).map { SIMD2(mm(at + $0 * 4), mm(at + $0 * 4 + 2)) }
            if !flat, count > lines[layer]?.count ?? 0 { lines[layer] = points }
            let ring = count > 3 && simd_distance(points[0], points[count - 1]) < 0.3
            func side(_ a: SIMD2<Float>, _ b: SIMD2<Float>) -> SIMD2<Float> { let d = b - a, l = simd_length(d); return l > 0.0001 ? SIMD2(-d.y, d.x) / l : .zero }
            for i in 0..<count {
                let before = i > 0 ? side(points[i - 1], points[i]) : ring ? side(points[count - 2], points[count - 1]) : .zero
                let after = i < count - 1 ? side(points[i], points[i + 1]) : ring ? side(points[0], points[1]) : .zero
                var n = before + after; let l = simd_length(n); n = l > 0.3 ? n / l : simd_length(after) > 0 ? after : before
                let reach = n * half / max(0.6, l > 0 && simd_length(before) > 0 && simd_length(after) > 0 ? l / 2 : 1), base = UInt32(place.count), p = points[i]
                if flat {
                    place += [SIMD3(p + reach, z), SIMD3(p - reach, z)]
                    normal += [SIMD3(0, 0, 1), SIMD3(0, 0, 1)]; paint += [colour, colour]
                    if i > 0 { index += [base - 2, base - 1, base, base, base - 1, base + 1] }
                } else {
                    // Two slopes meeting on top, which reads as a round bead and leaves no gap to the next layer.
                    let out = SIMD3(n, 0.25), up = SIMD3(n * 0.75, 0.75), back = SIMD3(-n, 0.25), over = SIMD3(-n * 0.75, 0.75)
                    place += [SIMD3(p + reach, low), SIMD3(p, z), SIMD3(p, z), SIMD3(p - reach, low)]
                    normal += [simd_normalize(out), simd_normalize(up), simd_normalize(over), simd_normalize(back)]; paint += [colour, colour, colour, colour]
                    if i > 0 { index += [base - 4, base - 3, base, base, base - 3, base + 1, base - 2, base - 1, base + 2, base + 2, base - 1, base + 3] }
                }
            }
        }
        guard !index.isEmpty else { return nil }
        func source(_ v: [SIMD3<Float>], _ s: SCNGeometrySource.Semantic) -> SCNGeometrySource {
            SCNGeometrySource(data: v.withUnsafeBytes { Data($0) }, semantic: s, vectorCount: v.count, usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: MemoryLayout<SIMD3<Float>>.stride)
        }
        geometry = SCNGeometry(sources: [source(place, .vertex), source(normal, .normal), source(paint, .color)],
                               elements: [SCNGeometryElement(data: index.withUnsafeBytes { Data($0) }, primitiveType: .triangles, primitiveCount: index.count / 3, bytesPerIndex: 4)])
        size = SIMD3(head.size[0], head.size[1], head.size[2]); tops = head.layers.map { $0[0] }; outlines = lines
    }
}

private extension SIMD3<Float> {
    var linear: SIMD3<Float> { SIMD3(pow(x, 2.2), pow(y, 2.2), pow(z, 2.2)) }
}
