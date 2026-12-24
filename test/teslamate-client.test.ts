import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mock, test } from "node:test";
import type { IClientOptions, MqttClient } from "mqtt";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type { BrokerSettings } from "../mqtt-connection.js";
import { TeslaMateClient } from "../teslamate-client.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const settings: BrokerSettings = {
  host: "broker.local",
  port: 1883,
  username: "mqtt-user",
  password: "secret",
  tls: false,
  caCertificate: "",
};

const SETTLE_MS = 1_000;
mock.timers.enable({ apis: ["setTimeout"] });

class FakeMqttClient extends EventEmitter {
  ended = false;
  subscribeError: Error | null = null;

  subscribe(_topics: string[], callback: (error: Error | null) => void) {
    callback(this.subscribeError);
  }

  end() {
    this.ended = true;
  }

  /** Connects, delivers the broker's retained messages and lets the client settle. */
  open(retained: Record<string, string> = {}) {
    this.emit("connect");
    for (const [topic, payload] of Object.entries(retained)) this.publish(topic, payload);
    mock.timers.tick(SETTLE_MS);
  }

  publish(topic: string, payload: string) {
    this.emit("message", topic, Buffer.from(payload));
  }
}

function setup() {
  const connections: FakeMqttClient[] = [];
  const client = new TeslaMateClient((_options: IClientOptions) => {
    const connection = new FakeMqttClient();
    connections.push(connection);
    return connection as unknown as MqttClient;
  });
  const changes: boolean[] = [];
  const errors: string[] = [];
  client.on("connection", (connected) => changes.push(connected));
  client.on("failure", (error) => errors.push(error.message));
  return {
    client, connections, changes, errors,
  };
}

await test("discovers vehicles by car id, falling back when a car has no name", () => {
  const { client, connections } = setup();
  client.configure(settings);
  connections[0].open();
  connections[0].publish("teslamate/cars/1/display_name", "Blue Thunder");
  connections[0].publish("teslamate/cars/2/battery_level", "40");
  connections[0].publish("teslamate/cars/2/display_name", "");
  connections[0].publish("teslamate/cars/3/display_name", "");

  assert.deepEqual(client.getVehicles().map(({ id, name }) => ({ id, name })), [
    { id: "1", name: "Blue Thunder" },
    { id: "2", name: "Tesla 2" },
  ]);
});

await test("knows a vehicle's model, or null when TeslaMate reports none", () => {
  const { client, connections } = setup();
  client.configure(settings);
  connections[0].open({ "teslamate/cars/1/model": "Cybertruck", "teslamate/cars/2/battery_level": "40" });
  assert.deepEqual(client.getVehicles().map(({ id, model }) => ({ id, model })), [
    { id: "1", model: "Cybertruck" },
    { id: "2", model: null },
  ]);

  connections[0].publish("teslamate/cars/1/model", "");
  assert.equal(client.getVehicle("1")?.model, null);
});

function reportedStates(property: string, payloads: string[]) {
  const { client, connections } = setup();
  const changes: unknown[] = [];
  client.on("state", (id, change) => {
    assert.equal(id, "1");
    changes.push(change);
  });
  client.configure(settings);
  connections[0].open({ "teslamate/cars/1/display_name": "Blue Thunder" });
  for (const payload of payloads) connections[0].publish(`teslamate/cars/1/${property}`, payload);
  return changes;
}

await test("reports battery levels, treats empty as unknown and ignores malformed values", () => {
  assert.deepEqual(
    reportedStates("battery_level", ["0", "88", "abc", "101", "-1", " ", ""]),
    [{ batteryLevel: 0 }, { batteryLevel: 88 }, { batteryLevel: null }],
  );
});

await test("reports the rated range in km", () => {
  assert.deepEqual(
    reportedStates("rated_battery_range_km", ["401.63", "0.0", "-5", "far", ""]),
    [{ rangeKm: 401.63 }, { rangeKm: 0 }, { rangeKm: null }],
  );
});

await test("reports yes/no values, ignoring anything but true, false and empty", () => {
  for (const [topic, property] of [
    ["locked", "locked"], ["doors_open", "doorsOpen"], ["windows_open", "windowsOpen"], ["is_climate_on", "climateOn"],
  ]) {
    assert.deepEqual(
      reportedStates(topic, ["true", "false", "maybe", ""]),
      [{ [property]: true }, { [property]: false }, { [property]: null }],
    );
  }
});

await test("reports temperatures, including below zero", () => {
  assert.deepEqual(
    reportedStates("inside_temp", ["20.8", "-7.5", "warm", ""]),
    [{ insideTemperature: 20.8 }, { insideTemperature: -7.5 }, { insideTemperature: null }],
  );
  assert.deepEqual(reportedStates("outside_temp", ["-0.5"]), [{ outsideTemperature: -0.5 }]);
});

await test("reports the odometer in km", () => {
  assert.deepEqual(reportedStates("odometer", ["1653.21", "-1"]), [{ odometerKm: 1653.21 }]);
});

await test("maps Tesla charging states to Homey's, with unrecognized states unknown", () => {
  assert.deepEqual(
    reportedStates("charging_state", ["Starting", "Charging", "Stopped", "Complete", "NoPower", "Disconnected", "Surprise", ""]),
    [
      "plugged_in_charging", "plugged_in_charging", "plugged_in_paused", "plugged_in", "plugged_in", "plugged_out", null, null,
    ].map((chargingState) => ({ chargingState })),
  );
});

await test("reports coordinates together and ignores malformed locations", () => {
  assert.deepEqual(
    reportedStates("location", [
      "{\"latitude\":35.278131,\"longitude\":-29.744801}",
      "{\"latitude\":0.0,\"longitude\":0.0}",
      "{\"latitude\":35.2}",
      "{\"latitude\":\"35\",\"longitude\":\"29\"}",
      "{\"latitude\":91,\"longitude\":0}",
      "null",
      "not json",
    ]),
    [{ latitude: 35.278131, longitude: -29.744801 }, { latitude: 0, longitude: 0 }],
  );
});

await test("reports the geofence and clears it when the car leaves", () => {
  assert.deepEqual(reportedStates("geofence", ["🏡 Home", ""]), [{ geofence: "🏡 Home" }, { geofence: null }]);
});

await test("connects only after retained messages arrived, without reporting them one by one", () => {
  const { client, connections } = setup();
  let stateEvents = 0;
  client.on("state", () => {
    stateEvents += 1;
  });
  client.configure(settings);
  connections[0].emit("connect");
  connections[0].publish("teslamate/cars/1/battery_level", "88");
  assert.equal(client.connected, false);
  mock.timers.tick(SETTLE_MS);

  assert.equal(client.connected, true);
  assert.equal(stateEvents, 0);
  assert.equal(client.getVehicle("1")?.state.batteryLevel, 88);
  assert.equal(client.getVehicle("9"), undefined);
});

await test("forgets a geofence that was cleared while the app was disconnected", () => {
  const { client, connections } = setup();
  client.configure(settings);
  connections[0].open({ "teslamate/cars/1/battery_level": "88", "teslamate/cars/1/geofence": "Home" });
  connections[0].emit("close");
  connections[0].open({ "teslamate/cars/1/battery_level": "80" });

  assert.equal(client.getVehicle("1")?.state.batteryLevel, 80);
  assert.equal(client.getVehicle("1")?.state.geofence, null);
});

await test("does not report a connection that drops before it settles", () => {
  const { client, connections, changes } = setup();
  client.configure(settings);
  connections[0].emit("connect");
  connections[0].emit("close");
  mock.timers.tick(SETTLE_MS);

  assert.equal(client.connected, false);
  assert.deepEqual(changes, []);
});

await test("reports each connection change once across failed reconnect attempts", () => {
  const { client, connections, changes } = setup();
  client.configure(settings);
  connections[0].open();
  connections[0].emit("close");
  connections[0].emit("close");
  assert.equal(client.connected, false);
  connections[0].open();

  assert.deepEqual(changes, [true, false, true]);
});

await test("stays disconnected when the broker denies the subscription", () => {
  const { client, connections, errors } = setup();
  client.configure(settings);
  connections[0].subscribeError = new Error("not authorized");
  connections[0].open();

  assert.equal(client.connected, false);
  assert.deepEqual(errors, ["not authorized"]);
});

await test("reconfiguring drops the old broker's vehicles and ignores its late events", () => {
  const { client, connections, changes } = setup();
  client.configure(settings);
  connections[0].open({ "teslamate/cars/1/display_name": "Old car" });
  client.configure({ ...settings, host: "other.local" });

  assert.equal(connections[0].ended, true);
  assert.deepEqual(client.getVehicles(), []);

  connections[1].open();
  connections[0].publish("teslamate/cars/1/display_name", "Old car");
  connections[0].emit("error", new Error("late"));
  connections[0].emit("close");
  assert.deepEqual(client.getVehicles(), []);
  assert.equal(client.connected, true);
  assert.deepEqual(changes, [true, false, true]);
});

await test("disconnects without reconnecting when settings are cleared", () => {
  const { client, connections } = setup();
  client.configure(settings);
  connections[0].open();
  client.configure(null);

  assert.equal(connections[0].ended, true);
  assert.equal(connections.length, 1);
  assert.equal(client.connected, false);
});

await test("reports connection errors without exposing the password", () => {
  const { client, connections, errors } = setup();
  client.configure(settings);
  connections[0].emit("error", new Error("rejected secret"));

  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /secret/);
});
