import assert from "node:assert/strict";
import { test } from "node:test";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import { droppedBelow, isSameGeofence, VehicleEvents } from "../vehicle-events.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const unknown = { batteryLevel: null, chargingState: null, geofence: null };

function geofenceEvent(card: string, geofence: string) {
  return { card, tokens: { geofence }, state: { geofence } };
}

await test("reports charging starting and stopping once", () => {
  const events = new VehicleEvents({ ...unknown, chargingState: "plugged_out" });
  const cards = (["plugged_in", "plugged_in_charging", "plugged_in_charging", "plugged_in_paused", "plugged_out"] as const)
    .map((chargingState) => events.update({ chargingState }).map(({ card }) => card));

  assert.deepEqual(cards, [[], ["charging_started"], [], ["charging_stopped"], []]);
});

await test("does not mistake a temporarily unknown charging state for a change", () => {
  const events = new VehicleEvents({ ...unknown, chargingState: "plugged_in_charging" });

  assert.deepEqual(events.update({ chargingState: null }), []);
  assert.deepEqual(events.update({ chargingState: "plugged_in_charging" }), []);
});

await test("does not report events for the first known charging state and battery level", () => {
  const events = new VehicleEvents(unknown);

  assert.deepEqual(events.update({ chargingState: "plugged_in_charging", batteryLevel: 5 }), []);
});

await test("reports leaving the old geofence before entering the new one", () => {
  const events = new VehicleEvents(unknown);

  assert.deepEqual(events.update({ geofence: "Home" }), [geofenceEvent("geofence_entered", "Home")]);
  assert.deepEqual(events.update({ geofence: "Home" }), []);
  assert.deepEqual(events.update({ geofence: "Work" }), [
    geofenceEvent("geofence_left", "Home"),
    geofenceEvent("geofence_entered", "Work"),
  ]);
  assert.deepEqual(events.update({ geofence: null }), [geofenceEvent("geofence_left", "Work")]);
});

await test("reports battery drops across an unknown level, but not charging", () => {
  const events = new VehicleEvents({ ...unknown, batteryLevel: 21 });

  assert.deepEqual(events.update({ batteryLevel: null }), []);
  assert.deepEqual(events.update({ batteryLevel: 18 }), [
    { card: "battery_dropped_below", tokens: { battery: 18 }, state: { previous: 21, current: 18 } },
  ]);
  assert.deepEqual(events.update({ batteryLevel: 30 }), []);
});

await test("unrelated changes report nothing", () => {
  const events = new VehicleEvents({ batteryLevel: 50, chargingState: "plugged_in_charging", geofence: "Home" });

  assert.deepEqual(events.update({ rangeKm: 100, locked: false }), []);
});

await test("a battery threshold matches only the drop that crosses it", () => {
  assert.equal(droppedBelow({ previous: 21, current: 20 }, 20), false);
  assert.equal(droppedBelow({ previous: 20, current: 19 }, 20), true);
  assert.equal(droppedBelow({ previous: 21, current: 18 }, 20), true);
  assert.equal(droppedBelow({ previous: 19, current: 18 }, 20), false);
});

await test("geofence names match regardless of case and surrounding spaces", () => {
  assert.equal(isSameGeofence("🏡 Home", " 🏡 home "), true);
  assert.equal(isSameGeofence("Home", "Work"), false);
  assert.equal(isSameGeofence(null, ""), false);
});
