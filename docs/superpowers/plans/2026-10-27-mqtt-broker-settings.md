# MQTT Broker Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users save MQTT broker settings, trust a self-signed broker certificate through a supplied CA PEM, and test the current configuration with a temporary MQTT connection.

**Architecture:** Extend the existing settings view and persist values with Homey's settings API. A protected Homey POST endpoint validates the unsaved form payload and calls a small MQTT connection helper; the helper succeeds only on MQTT connect acknowledgement, applies TLS verification and optional CA trust, times out, and always closes the client.

**Tech Stack:** Homey SDK v3, TypeScript, Node.js 24+, MQTT.js, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-10-27-mqtt-broker-settings-design.md`

## Global Constraints

- The test is temporary and does not establish an ongoing subscription.
- A self-signed server certificate is supported by trusting its PEM certificate/CA; TLS certificate-chain and hostname validation remain enabled.
- Do not support client-certificate authentication (mTLS) in this change.
- Do not log credentials or CA contents; do not include the password in responses.
- Preserve normal TLS verification and hostname checks; never use `rejectUnauthorized: false`.
- The generated `app.json` should remain generated from the compose manifest.
- The existing username/password key names should remain compatible; new settings use stable, explicit broker/TLS keys.

## Review Focus

- Missing host, malformed host, and ports outside 1–65535 must fail before opening a socket; test each boundary in the settings payload parser.
- A CA must be passed only when TLS is enabled, and TLS must keep verification enabled; assert MQTT connection options for TLS-on/off configurations.
- An invalid CA or broker rejection must fail without revealing the password; test safe failure messages and confirm the test connection is closed.
- A broker that never acknowledges must time out and close the client; test the timeout path with a short injected timeout.
- Testing unsaved values must not save or mutate settings; manually verify Test before Save in the settings view and confirm only Save persists fields.

---

### Task 1: Add broker fields and settings persistence

**Files:**
- Modify: `settings/index.html`

**Interfaces:**
- Consumes: Existing Homey settings view API and current `username` / `password` keys.
- Produces: Form controls with IDs `brokerHost`, `brokerPort`, `username`, `password`, `tlsEnabled`, and `caCertificate`; load/save handlers for keys `brokerHost`, `brokerPort`, `username`, `password`, `tlsEnabled`, and `caCertificate`.

- [ ] **Step 1: Extend the existing form**

Add required host and numeric port fields, keep username/password, add a TLS checkbox and optional PEM CA textarea. Use port default `1883`, TLS off by default, and mark CA as applicable only when TLS is enabled. Add separate buttons with IDs `testConnection` and `save`, plus status element ID `connectionStatus` with `role="status"`; do not wire the test button yet.
```html
<div class="homey-form-group">
  <label class="homey-form-label" for="brokerHost">Broker host</label>
  <input class="homey-form-input" id="brokerHost" type="text" required />
</div>
<div class="homey-form-group">
  <label class="homey-form-label" for="brokerPort">Broker port</label>
  <input class="homey-form-input" id="brokerPort" type="number" min="1" max="65535" value="1883" required />
</div>
```

Use the same Homey form classes for the username, password, TLS checkbox, and CA PEM textarea; the CA textarea must remain editable when TLS is switched off so saved data is not lost.

- [ ] **Step 2: Load all saved values**

Read each named Homey setting during `onHomeyReady`. Display the saved numeric port or `1883` when no value exists; default TLS to unchecked and leave other missing values empty. Keep the existing username/password setting names.

- [ ] **Step 3: Save all fields only on Save**

Wrap `Homey.set` callbacks in promises and await all six writes. Disable Save while writes are pending; report success only after all writes complete, and display Homey errors without clearing entered values. Do not call `Homey.set` from the Test button.
```js
const writes = Object.entries(values).map(([key, value]) => new Promise((resolve, reject) => {
  Homey.set(key, value, (err) => err ? reject(err) : resolve());
}));
await Promise.all(writes);
```

Catch a rejected write, leave the form intact, and re-enable Save in `finally`.

- [ ] **Step 4: Smoke the settings form**

Open the standalone settings HTML in a browser with a Homey settings API shim. Enter distinct values in every field, save, reload, and verify all values including username/password and CA PEM are restored. Verify TLS toggling does not clear the CA field.

### Task 2: Implement and test the temporary MQTT connection helper

**Files:**
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Create: `mqtt-connection.ts`
- Create: `test/mqtt-connection.test.ts`

**Interfaces:**
- Produces: `BrokerTestSettings = { host: string; port: number; username: string; password: string; tls: boolean; caCertificate: string; }`.
- Produces: `parseBrokerTestSettings(value: unknown): BrokerTestSettings`, which throws a safe validation error for invalid input.
- Produces: `testMqttConnection(settings: BrokerTestSettings, connect?, timeoutMs?): Promise<void>`; optional `connect` and `timeoutMs` exist to deterministically test connection outcomes.

- [ ] **Step 1: Add MQTT.js and the test script**

Add `mqtt` as a runtime dependency with `pnpm add mqtt`. Add this exact script to `package.json`; `pnpm-lock.yaml` is updated by pnpm:

```json
"test": "pnpm build && node --test .homeybuild/test/*.test.js"
```

- [ ] **Step 2: Write failing helper tests**

Create `test/mqtt-connection.test.ts` with `node:test`, `node:assert/strict`, and a fake EventEmitter-based MQTT client. Cover valid payload parsing, empty host, non-integer/out-of-range ports, connect acknowledgement, broker error, timeout, client cleanup on every outcome, plain MQTT options, TLS protocol/options with a supplied CA, absence of CA when TLS is off, and ensure passwords never appear in thrown errors. Use a deterministic fake client, for example:
```ts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { MqttClient } from "mqtt";
import { testMqttConnection, type BrokerTestSettings } from "../mqtt-connection.js";

const validSettings: BrokerTestSettings = {
  host: "127.0.0.1", port: 1883, username: "user", password: "secret", tls: false, caCertificate: "",
};
```

```ts
test("closes after MQTT connect acknowledgement", async () => {
  let ended = false;
  const client = Object.assign(new EventEmitter(), { end: () => { ended = true; } });
  const attempt = testMqttConnection(validSettings, () => {
    queueMicrotask(() => client.emit("connect"));
    return client as unknown as MqttClient;
  }, 50);

  await assert.doesNotReject(attempt);
  assert.equal(ended, true);
});
```

- [ ] **Step 3: Run helper tests and confirm they fail**

Run: `pnpm test`
Expected: FAIL during TypeScript compilation because `mqtt-connection.ts` and its exported functions do not exist yet.

- [ ] **Step 4: Implement parsing and connection lifecycle**

Validate host as a non-empty hostname or IP without a scheme, path, or control characters; allow IPv4 and IPv6 literals. Require integer port 1–65535 and string credentials/CA values. Connect with MQTT.js using `protocol: "mqtt"` or `"mqtts"`, the supplied host/port/auth, optional `ca` only when TLS is enabled, `rejectUnauthorized: true` for TLS, `reconnectPeriod: 0`, and `connectTimeout: 10_000`. Resolve only on the `connect` event. On connect or error (including MQTT.js timeout), remove listeners and force-close the client exactly once. Never publish or subscribe.
```ts
const options: IClientOptions = {
  protocol: settings.tls ? "mqtts" : "mqtt",
  host: settings.host,
  port: settings.port,
  username: settings.username,
  password: settings.password,
  reconnectPeriod: 0,
  connectTimeout: 10_000,
  ...(settings.tls ? { rejectUnauthorized: true } : {}),
  ...(settings.tls && settings.caCertificate ? { ca: settings.caCertificate } : {}),
};
```

MQTT.js owns the `connectTimeout` timer. Attach one-shot `connect` and `error` listeners and route both through one idempotent finish function that removes both listeners and calls `client.end(true)` before settling the promise. Convert errors to a message that excludes the supplied password.

- [ ] **Step 5: Run helper tests and confirm they pass**

Run: `pnpm test`
Expected: PASS for parsing, success, error, timeout, cleanup, and TLS option cases.


### Task 3: Add a protected Homey test endpoint and wire the test button

**Files:**
- Modify: `.homeycompose/app.json`
- Modify: `package.json`
- Create: `api.mts`
- Create: `test/api.test.ts`
- Modify: `settings/index.html`

**Interfaces:**
- Produces: Protected `POST /mqtt/test` route named `testMqttConnection` in the app manifest.
- Produces: API response `{ ok: true }` on MQTT connect acknowledgement or `{ ok: false, message: string }` for validation/connection failure; no password or CA PEM in the response.
- Consumes: `parseBrokerTestSettings` and `testMqttConnection` from `mqtt-connection.ts`.
- Receives connection-test payload `{ host, port, username, password, tls, caCertificate }`; the settings view maps from persisted Homey keys `brokerHost`, `brokerPort`, and `tlsEnabled`.
- Produces UI action IDs `save`, `testConnection`, and `connectionStatus` for the save/test buttons and accessible status element.

- [ ] **Step 1: Register the protected route**

Add `"testMqttConnection": { "method": "POST", "path": "/mqtt/test" }` under `api` in `.homeycompose/app.json`. Do not mark it public and do not edit generated `app.json` by hand.
```json
"api": {
  "testMqttConnection": {
    "method": "POST",
    "path": "/mqtt/test"
  }
}
```

Homey keeps this route protected by default; do not add `"public": true`.
**Step 2 example:**
```ts
import { parseBrokerTestSettings, testMqttConnection as connectToBroker } from "./mqtt-connection.js";

export default {
  async testMqttConnection({ body }: { body: unknown }) {
    try {
      await connectToBroker(parseBrokerTestSettings(body));
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : "Connection failed",
      };
    }
  },
};
```

Keep parser errors generic and make the connection helper scrub the password before exposing MQTT errors; do not log request bodies.
**Step 3 example:**

```js
var brokerHostElement = document.getElementById("brokerHost");
var brokerPortElement = document.getElementById("brokerPort");
var usernameElement = document.getElementById("username");
var passwordElement = document.getElementById("password");
var tlsElement = document.getElementById("tlsEnabled");
var caElement = document.getElementById("caCertificate");
var testButton = document.getElementById("testConnection");
var statusElement = document.getElementById("connectionStatus");

function readFormValues() {
  return {
    host: brokerHostElement.value.trim(),
    port: Number(brokerPortElement.value),
    username: usernameElement.value,
    password: passwordElement.value,
    tls: tlsElement.checked,
    caCertificate: caElement.value,
  };
}

testButton.addEventListener("click", function () {
  testButton.disabled = true;
  statusElement.textContent = "Testing connection…";
  Homey.api("POST", "/mqtt/test", readFormValues(), function (err, result) {
    statusElement.textContent = err
      ? "Connection test request failed"
      : result.ok ? "Connection successful" : result.message;
    testButton.disabled = false;
  });
});
```

`readFormValues()` only reads fields; it must not call `Homey.set`. Re-enable Test on both transport errors and ordinary success/failure responses.

- [ ] **Step 2: Implement the TypeScript API handler**

Create the SDK v3 API module using the default-exported handler-object convention. Read the POST `body`, call `parseBrokerTestSettings`, then await `testMqttConnection`. Return `{ ok: true }` only on success. Catch validation and connection failures and return `{ ok: false, message }`; ensure messages do not contain the password or CA contents, and do not log request bodies.

- [ ] **Step 3: Connect the settings button to the endpoint**

On Test click, collect current form values and call `Homey.api("POST", "/mqtt/test", payload, callback)`. Do not save settings. Disable only the Test button until completion, show a connecting state, then show the returned success/failure message in the status element. Handle Homey API transport errors and re-enable the button in every callback path.

- [ ] **Step 4: Exercise success and failure from the settings page**

With a reachable MQTT broker, verify valid values produce success and an incorrect password or unreachable host produces failure. Change a field without saving and verify Test uses the changed value; reload afterward and verify the unsaved value was not persisted. Confirm no connection remains open after each test.

### Task 4: Document behavior and run project verification

**Files:**
- Modify: `README.md`

**Interfaces:**
- Documents: required broker host/port, auth fields, TLS toggle, optional trusted PEM CA semantics, separate Save/Test actions, and that the test does not subscribe or hold a persistent connection.

- [ ] **Step 1: Add concise configuration documentation**

Document the settings, default port `1883`, trusted CA behavior for self-signed broker server certificates, strict TLS verification, and test semantics in `README.md`. State that client-certificate authentication is not supported.

- [ ] **Step 2: Run the complete verification set**

Run: `pnpm test`
Run: `pnpm build`
Run: `pnpm lint`
Run: `pnpm exec eslint --ext .ts,.mts --ignore-path .gitignore api.mts mqtt-connection.ts test/api.test.ts test/mqtt-connection.test.ts`
Run: `pnpm exec homey app validate --level debug`
Run: `pnpm exec homey app validate --path .superpowers/sdd/2026-10-27-mqtt-broker-settings/validation-app --level debug`
Expected: `pnpm test`, `pnpm build`, and feature-owned lint pass. Full `pnpm lint` reports eight existing single-quote violations in untracked `drivers/vehicle/device.ts` and `drivers/vehicle/driver.ts`; do not modify those files. Direct validation may fail while the existing `.homeybuild/node_modules` directory is present; validation in the isolated copy must recognize the protected POST route and packaged API module.

- [ ] **Step 3: Perform the end-to-end smoke check**

Use the browser settings page with a Homey API shim to verify Test sends unsaved values, displays success/failure/transport feedback, re-enables the button, and does not persist settings. Use a temporary local MQTT broker to verify plain MQTT success, trusted self-signed TLS success, untrusted and hostname-mismatched certificate rejection, authentication failure, timeout, and client disconnect after every attempt. Never disable TLS verification.

- [ ] **Step 4: Review only feature-owned changes**

Confirm the feature changes are limited to the settings view, MQTT helper/tests, manifest/API route, dependency/lockfile, and README; preserve all pre-existing unrelated worktree changes.
