import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dimmableIds, energyId, forRoles, lampName, listed, missingFrom, parseHome } from "./home.ts";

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
  const paths = ["/cameras", "/energy", "/network", "/lights", "/media"];
  for (const path of paths) {
    assert.equal(missingFrom(null, path), null);
    assert.equal(missingFrom(parseHome(full), path), null);
    assert.ok(missingFrom(parseHome(empty), path));
  }
  assert.equal(missingFrom(parseHome(empty), "/settings"), null);
});

test("a scene reaches only the lamps that are there", () => {
  const home = parseHome({ ...full, lamps: full.lamps.slice(1) });
  const steps = forRoles(home, { bedside_light: "off", main_light: "on" });
  assert.deepEqual(steps.map((s) => [s.lamp.entity_id, s.want]), [["light.table_lamp", "on"]]);
});

test("lights that dim, with those nobody gave a part", () => {
  const shelf = { role: "accent_light", entity_id: "light.shelf", name: "Shelf", dims: false };
  const home = parseHome({ ...full, lamps: [full.lamps[0], shelf] });
  assert.deepEqual(dimmableIds(home, ["light.shelf", "light.hall", "switch.desk"]), ["light.hall", "light.bedside"]);
});

test("names", () => {
  const [bedside] = parseHome(full).lamps;
  assert.equal(lampName(bedside), "Bedside lamp");
  assert.equal(lampName({ ...bedside, name: "Night light" }), "Night light");
  assert.equal(listed(["a", "b", "c"]), "a, b and c");
  assert.equal(energyId("switch.kettle"), "sensor.kettle_energy");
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
