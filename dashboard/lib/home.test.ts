import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listed, parseHome } from "./home.ts";
import { pageAt, pagesFor } from "./pages.ts";

const full = {
  room: "Bedroom",
  lamps: [
    { role: "bedside_light", entity_id: "light.bedside", name: "Bedside", dims: true },
    { role: "main_light", entity_id: "light.table_lamp", name: "Table", dims: true },
    { role: "accent_light", entity_id: "switch.corner_lamp", name: "Corner", dims: false },
  ],
  purifier: "fan.air_purifier",
  plugs: [{ entity_id: "switch.desk", name: "Desk", protected: true }],
  sensors: { door: "binary_sensor.room_door" },
  cameras: [{ kind: "room", entity_id: "camera.bedroom_camera", name: "Bedroom Cam", stream: "x" }],
  parts: ["printer", "wifi", "downloads"],
};
const empty = { room: "Room", lamps: [], purifier: null, plugs: [], sensors: {}, cameras: [], parts: [] };

test("reads a full home and an empty one", () => {
  const home = parseHome(full);
  assert.deepEqual(home.lamps, full.lamps);
  assert.equal(home.cameras[0].name, "Bedroom Cam");
  assert.deepEqual(parseHome(empty), empty);
});

test("a broken reply is never taken for an empty home", () => {
  for (const bad of [null, "<html>", {}, { detail: "Not Found" }, { ...empty, lamps: undefined }, { ...empty, parts: null }]) {
    assert.throws(() => parseHome(bad));
  }
});

test("a plug is locked unless the reply clearly says otherwise", () => {
  const plug = { entity_id: "switch.kettle", name: "Kettle" };
  const locked = (p: object) => parseHome({ ...empty, plugs: [{ ...plug, ...p }] }).plugs[0].protected;
  assert.deepEqual([locked({}), locked({ protected: null }), locked({ protected: true }), locked({ protected: false })], [true, true, true, false]);
});

test("pages about devices the home does not have are left out, once that is known", () => {
  const paths = (home: ReturnType<typeof parseHome> | null) => pagesFor(home).map((p) => p.path);
  assert.deepEqual(paths(parseHome(empty)), ["/", "/today", "/kitchen", "/routines", "/system"]);
  assert.ok(paths(parseHome(full)).includes("/camera") && !paths(parseHome(full)).includes("/music"));
  assert.ok(paths(null).includes("/music"));
  assert.equal(pageAt("/system/server")?.name, "System");
});

test("names", () => {
  assert.equal(listed(["a", "b", "c"]), "a, b and c");
});

test("no device of one home is named in the dashboard", () => {
  const FIXED = /light\.(bedside|table_lamp)|switch\.(corner_lamp|workstation|desk)|fan\.air_purifier|air_purifier_(pm|temp|hum)|room_door|bathroom_sensor|sensor\.room_|camera\.(bedroom|printer)/;
  const root = join(import.meta.dirname, "..");
  const found = ["app", "components", "lib"].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts"))
      .flatMap((name) =>
        readFileSync(join(root, folder, name), "utf8")
          .split("\n")
          .flatMap((line, i) => (FIXED.test(line) ? [`${folder}/${name}:${i + 1} ${line.trim()}`] : [])),
      ),
  );
  assert.deepEqual(found, []);
});
