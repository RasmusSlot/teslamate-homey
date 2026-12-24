import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { test } from "node:test";
import type { IClientOptions, MqttClient } from "mqtt";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits mqtt-connection.js from mqtt-connection.ts. */
import {
  parseBrokerSettings,
  testMqttConnection,
  type BrokerSettings,
} from "../mqtt-connection.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const validSettings: BrokerSettings = {
  host: "127.0.0.1",
  port: 1883,
  username: "mqtt-user",
  password: "secret",
  tls: false,
  caCertificate: "",
};

const validPayload = { ...validSettings };

function createFakeClient() {
  const emitter = new EventEmitter();
  let endCalls = 0;
  const client = Object.assign(emitter, {
    end: () => {
      endCalls += 1;
    },
  });

  return {
    client: client as unknown as MqttClient,
    emit: (event: string, ...args: unknown[]) => emitter.emit(event, ...args),
    listenerCount: (event: string) => emitter.listenerCount(event),
    get endCalls() {
      return endCalls;
    },
  };
}

await test("parses a valid broker test payload", () => {
  assert.deepEqual(parseBrokerSettings(validPayload), validSettings);
});

await test("rejects a missing broker host", () => {
  assert.throws(() => parseBrokerSettings({ ...validPayload, host: " " }), /host/i);
});

await test("rejects a broker URL where a hostname is required", () => {
  assert.throws(() => parseBrokerSettings({ ...validPayload, host: "mqtt://broker.local" }), /host/i);
});

await test("rejects invalid broker ports", () => {
  for (const port of [0, 65536, 1883.5, "1883"]) {
    assert.throws(() => parseBrokerSettings({ ...validPayload, port }), /port/i);
  }
});

await test("resolves only after MQTT connect acknowledgement and closes the client", async () => {
  const fake = createFakeClient();
  const connect = (_options: IClientOptions) => {
    queueMicrotask(() => fake.emit("connect"));
    return fake.client;
  };

  await testMqttConnection(validSettings, connect, 50);

  assert.equal(fake.endCalls, 1);
  assert.equal(fake.listenerCount("connect"), 0);
  assert.equal(fake.listenerCount("error"), 0);
});

await test("rejects broker errors without exposing the password and closes the client", async () => {
  const fake = createFakeClient();
  const connect = (_options: IClientOptions) => {
    queueMicrotask(() => fake.emit("error", new Error("rejected secret")));
    return fake.client;
  };

  await assert.rejects(testMqttConnection(validSettings, connect, 50), (error: Error) => {
    assert.match(error.message, /rejected/i);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  assert.equal(fake.endCalls, 1);
});

await test("closes a client after MQTT.js reports its connection timeout", async () => {
  const fake = createFakeClient();
  let capturedOptions: IClientOptions | undefined;
  const connect = (options: IClientOptions) => {
    capturedOptions = options;
    queueMicrotask(() => fake.emit("error", new Error("connack timeout")));
    return fake.client;
  };

  await assert.rejects(testMqttConnection(validSettings, connect, 5), /did not respond in time/i);

  assert.equal(capturedOptions?.connectTimeout, 5);
  assert.equal(fake.endCalls, 1);
});

await test("rejects when the broker closes the connection before acknowledging it", { timeout: 5_000 }, async () => {
  const server = createServer((socket) => {
    socket.once("data", () => socket.end());
  });
  server.unref();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  try {
    await assert.rejects(testMqttConnection({ ...validSettings, port }, undefined, 1_000), /closed the connection/i);
  } finally {
    server.close();
  }
});

await test("explains a refused connection to a name with several addresses", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");

  await assert.rejects(
    testMqttConnection({ ...validSettings, host: "localhost", port }, undefined, 1_000),
    /refused the connection.*host and port/i,
  );
});

await test("explains what to check for common connection errors", async () => {
  for (const [code, expected] of [
    ["ENOTFOUND", /hostname/i],
    ["EHOSTUNREACH", /cannot be reached/i],
    ["ETIMEDOUT", /did not respond in time/i],
    ["ECONNRESET", /closed the connection.*TLS/i],
    ["DEPTH_ZERO_SELF_SIGNED_CERT", /not trusted.*CA certificate/i],
    ["ERR_TLS_CERT_ALTNAME_INVALID", /different hostname/i],
    [4, /username and password/i],
    [5, /username and password/i],
  ] as const) {
    const fake = createFakeClient();
    const connect = (_options: IClientOptions) => {
      queueMicrotask(() => fake.emit("error", Object.assign(new Error("raw"), { code })));
      return fake.client;
    };
    await assert.rejects(testMqttConnection(validSettings, connect, 50), expected);
  }
});

await test("uses plain MQTT options without TLS certificate settings", async () => {
  const fake = createFakeClient();
  let capturedOptions: IClientOptions | undefined;
  const connect = (options: IClientOptions) => {
    capturedOptions = options;
    queueMicrotask(() => fake.emit("connect"));
    return fake.client;
  };

  await testMqttConnection(validSettings, connect, 50);

  assert.equal(capturedOptions?.protocol, "mqtt");
  assert.equal(capturedOptions?.host, validSettings.host);
  assert.equal(capturedOptions?.port, validSettings.port);
  assert.equal("ca" in (capturedOptions ?? {}), false);
  assert.equal("rejectUnauthorized" in (capturedOptions ?? {}), false);
});

await test("uses verified TLS and a supplied CA certificate", async () => {
  const fake = createFakeClient();
  let capturedOptions: IClientOptions | undefined;
  const caCertificate = "-----BEGIN CERTIFICATE-----\ntrusted-ca\n-----END CERTIFICATE-----";
  const connect = (options: IClientOptions) => {
    capturedOptions = options;
    queueMicrotask(() => fake.emit("connect"));
    return fake.client;
  };

  await testMqttConnection({ ...validSettings, tls: true, caCertificate }, connect, 50);

  assert.equal(capturedOptions?.protocol, "mqtts");
  assert.equal(capturedOptions?.ca, caCertificate);
  assert.equal(capturedOptions?.rejectUnauthorized, true);
});

await test("does not pass a CA certificate when TLS is disabled", async () => {
  const fake = createFakeClient();
  let capturedOptions: IClientOptions | undefined;
  const connect = (options: IClientOptions) => {
    capturedOptions = options;
    queueMicrotask(() => fake.emit("connect"));
    return fake.client;
  };

  await testMqttConnection({ ...validSettings, caCertificate: "unused-ca" }, connect, 50);

  assert.equal(capturedOptions?.protocol, "mqtt");
  assert.equal("ca" in (capturedOptions ?? {}), false);
});
await test("supplies a silent MQTT.js logger so connection options cannot log credentials", async () => {
  const fake = createFakeClient();
  let capturedOptions: IClientOptions | undefined;
  const connect = (options: IClientOptions) => {
    capturedOptions = options;
    queueMicrotask(() => fake.emit("connect"));
    return fake.client;
  };

  await testMqttConnection(validSettings, connect, 50);

  assert.equal(typeof capturedOptions?.log, "function");
});
