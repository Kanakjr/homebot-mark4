import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, containerWords, copies, healthOf, perDay, plainName, serviceText, sizeText, sortContainers, speedText, trafficLines, whenOf, type Container } from "./system.ts";

const c = (name: string, status = "running", health: string | null = null, uptime = ""): Container => ({ name, image: "x", status, health, uptime });

test("containers in trouble come first, stopped ones last", () => {
  const list = [c("b"), c("old", "exited"), c("sick", "running", "unhealthy"), c("a")];
  assert.deepEqual(sortContainers(list).map((x) => x.name), ["sick", "a", "b", "old"]);
  assert.deepEqual([healthOf(c("x", "restarting")), healthOf(c("x", "exited")), healthOf(c("x", "exited", "unhealthy"))], ["bad", "off", "off"]);
  assert.equal(containerWords(c("a", "running", null, "19h 22m")), "Up 19 hours");
  assert.equal(containerWords(c("a", "running", null, "1d 2h")), "Up 1 day");
  assert.equal(containerWords(c("a", "running", "unhealthy")), "Not healthy");
});

test("a backup is late only when its own rhythm was missed", () => {
  const now = whenOf("2030-05-20 12:00:00")!;
  const b = { gdrive_mirror: { last_sync: "2030-05-19 12:30:00", size: "23.2G" }, gdrive_snapshots: { snapshots: [{ name: "a", size: "1G", date: "2030-05-01 02:00" }, { name: "b", size: "17G", date: "2030-05-10 02:00" }] } };
  const [daily, weekly] = copies(b, now);
  assert.deepEqual([daily.late, daily.size], [false, "23.2 GB"]);
  assert.deepEqual([weekly.late, weekly.size], [true, "17 GB"]);
  assert.equal(copies({ gdrive_mirror: {} }, now)[0].late, true);
  assert.deepEqual(copies({}, now), []);
  assert.deepEqual([ago(null, now), ago(now - 90_000 * 60, now), ago(now - 86_400_000 * 10, now)], ["Never", "2 hours ago", "10 days ago"]);
});

test("words", () => {
  assert.equal(plainName("homebot-voice_two"), "Homebot voice two");
  assert.equal(serviceText("http://host.docker.internal:80/"), "this Mac:80");
  assert.equal(sizeText("595M"), "595 MB");
  assert.deepEqual([0, 512, 2714, 147_296].map(speedText), ["0 kB/s", "512 kB/s", "2.7 MB/s", "147 MB/s"]);
});

test("traffic falls in its own step and gaps stay gaps", () => {
  const now = Date.parse("2030-05-20T12:00:00Z");
  const t = trafficLines([{ entity_id: "sensor.x_download_speed", value: 10, ts: "2030-05-20T11:50:00" }, { entity_id: "sensor.x_download_speed", value: 30, ts: "2030-05-20T11:40:00" }, { entity_id: "sensor.x_upload_speed", value: 5, ts: "2030-05-20T08:30:00" }], 4, 4, now);
  assert.deepEqual(t.down, [null, null, null, 20]);
  assert.deepEqual(t.up, [5, null, null, null]);
});

test("days without a record are not zero", () => {
  const rows = [{ day: "2030-05-19", n: 2 }, { day: "2030-05-19", n: 3 }, { day: "2030-05-20", n: 0 }];
  assert.deepEqual(perDay(rows, 3, (r) => r.n, new Date(2030, 4, 20, 9)).map((d) => d.value), [null, 5, 0]);
});
