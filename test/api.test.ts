import assert from "node:assert/strict";
import { test } from "node:test";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits api.mjs from api.mts. */
import api from "../api.mjs";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

await test("returns safe validation feedback without echoing credentials or CA contents", async () => {
  const password = "secret-password-do-not-return";
  const caCertificate = "private-test-ca-pem-do-not-return";
  const result = await api.testMqttConnection({
    body: {
      host: "mqtt://broker.local",
      port: 1883,
      username: "secret-username-do-not-return",
      password,
      tls: true,
      caCertificate,
    },
  });

  assert.equal(result.ok, false);
  assert.ok("message" in result);
  assert.match(result.message, /host/i);
  assert.doesNotMatch(JSON.stringify(result), /secret-password-do-not-return/);
  assert.doesNotMatch(JSON.stringify(result), /secret-username-do-not-return/);
  assert.doesNotMatch(JSON.stringify(result), /private-test-ca-pem-do-not-return/);
});
