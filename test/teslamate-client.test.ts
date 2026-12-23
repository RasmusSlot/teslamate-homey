import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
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

class FakeMqttClient extends EventEmitter {
  ended = false;
  subscribeError: Error | null = null;

  subscribe(_topics: string[], callback: (error: Error | null) => void) {
    callback(this.subscribeError);
  }

  end() {
    this.ended = true;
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
  connections[0].emit("connect");
  connections[0].publish("teslamate/cars/1/display_name", "Blue Thunder");
  connections[0].publish("teslamate/cars/2/battery_level", "40");
  connections[0].publish("teslamate/cars/2/display_name", "");

  assert.deepEqual(client.getVehicles().map(({ id, name }) => ({ id, name })), [
    { id: "1", name: "Blue Thunder" },
    { id: "2", name: "Tesla 2" },
  ]);
});

await test("reports battery levels, treats empty as unknown and ignores malformed values", () => {
  const { client, connections } = setup();
  const levels: unknown[] = [];
  client.on("battery", (id, level) => levels.push([id, level]));
  client.configure(settings);
  connections[0].emit("connect");
  for (const payload of ["0", "88", "abc", "101", "-1", " ", ""]) {
    connections[0].publish("teslamate/cars/1/battery_level", payload);
  }

  assert.deepEqual(levels, [["1", 0], ["1", 88], ["1", null]]);
  assert.equal(client.getBatteryLevel("1"), null);
  assert.equal(client.getBatteryLevel("9"), undefined);
});

await test("reports each connection change once across failed reconnect attempts", () => {
  const { client, connections, changes } = setup();
  client.configure(settings);
  connections[0].emit("connect");
  connections[0].emit("close");
  connections[0].emit("close");
  assert.equal(client.connected, false);
  connections[0].emit("connect");

  assert.deepEqual(changes, [true, false, true]);
});

await test("stays disconnected when the broker denies the subscription", () => {
  const { client, connections, errors } = setup();
  client.configure(settings);
  connections[0].subscribeError = new Error("not authorized");
  connections[0].emit("connect");

  assert.equal(client.connected, false);
  assert.deepEqual(errors, ["not authorized"]);
});

await test("reconfiguring drops the old broker's vehicles and ignores its late events", () => {
  const { client, connections, changes } = setup();
  client.configure(settings);
  connections[0].emit("connect");
  connections[0].publish("teslamate/cars/1/display_name", "Old car");
  client.configure({ ...settings, host: "other.local" });

  assert.equal(connections[0].ended, true);
  assert.deepEqual(client.getVehicles(), []);

  connections[1].emit("connect");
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
  connections[0].emit("connect");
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
