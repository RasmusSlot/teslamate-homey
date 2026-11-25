/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits mqtt-connection.js from mqtt-connection.ts. */
import {
  parseBrokerTestSettings,
  testMqttConnection,
} from "./mqtt-connection.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

export default {
  async testMqttConnection({ body }: { body: unknown }) {
    try {
      await testMqttConnection(parseBrokerTestSettings(body));
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : "MQTT connection test failed.",
      };
    }
  },
};
