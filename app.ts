import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import { parseBrokerSettings } from "./mqtt-connection.js";
import { TeslaMateClient } from "./teslamate-client.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const { App } = Homey;

const BROKER_SETTING_KEYS = ["brokerHost", "brokerPort", "username", "password", "tlsEnabled", "caCertificate"];
const SETTINGS_DEBOUNCE_MS = 500;

export default class TeslaMateApp extends App {
  readonly teslaMate = new TeslaMateClient();
  private settingsTimer: NodeJS.Timeout | null = null;

  async onInit() {
    this.teslaMate.on("connection", (connected) => {
      this.log(connected ? "Connected to MQTT broker" : "Disconnected from MQTT broker");
    });
    this.teslaMate.on("failure", (error) => this.error("MQTT:", error.message));

    // The settings page writes each key separately; reconnect once after the last write.
    const onSettingChanged = (key: string) => {
      if (!BROKER_SETTING_KEYS.includes(key)) return;
      if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
      this.settingsTimer = this.homey.setTimeout(() => this.connectToBroker(), SETTINGS_DEBOUNCE_MS);
    };
    this.homey.settings.on("set", onSettingChanged);
    this.homey.settings.on("unset", onSettingChanged);

    this.connectToBroker();
  }

  async onUninit() {
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
    this.teslaMate.configure(null);
  }

  private connectToBroker() {
    const { settings } = this.homey;
    try {
      this.teslaMate.configure(settings.get("brokerHost") ? parseBrokerSettings({
        host: settings.get("brokerHost"),
        port: settings.get("brokerPort") ?? 1883,
        username: settings.get("username") ?? "",
        password: settings.get("password") ?? "",
        tls: settings.get("tlsEnabled") ?? false,
        caCertificate: settings.get("caCertificate") ?? "",
      }) : null);
    } catch (error) {
      this.error("Unable to connect to MQTT broker:", error instanceof Error ? error.message : error);
    }
  }
}
