import { EventEmitter } from "node:events";
import mqtt, { type MqttClient } from "mqtt";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits mqtt-connection.js from mqtt-connection.ts. */
import {
  brokerConnectionOptions,
  sanitizeConnectionError,
  type BrokerSettings,
  type MqttConnect,
} from "./mqtt-connection.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

export type Vehicle = {
  id: string;
  name: string;
  /** `null` when TeslaMate reports no value, `undefined` before the first report. */
  batteryLevel?: number | null;
};

type TeslaMateEvents = {
  connection: [connected: boolean];
  battery: [vehicleId: string, level: number | null];
  failure: [error: Error];
};

const RECONNECT_PERIOD_MS = 10_000;
const TOPICS = ["teslamate/cars/+/display_name", "teslamate/cars/+/battery_level"];
const TOPIC_PATTERN = /^teslamate\/cars\/([^/]+)\/(display_name|battery_level)$/;

/** Returns `undefined` for malformed payloads. TeslaMate publishes an empty payload for "no value". */
function parseBatteryLevel(payload: string): number | null | undefined {
  if (payload === "") return null;
  if (!/^\d+(\.\d+)?$/.test(payload)) return undefined;
  const level = Number(payload);
  return level <= 100 ? level : undefined;
}

/** Holds the app's single broker connection and the latest state of every TeslaMate vehicle. */
export class TeslaMateClient extends EventEmitter<TeslaMateEvents> {
  private mqttClient: MqttClient | null = null;
  private vehicles = new Map<string, Vehicle>();
  private isConnected = false;

  constructor(private readonly connect: MqttConnect = mqtt.connect) {
    super();
  }

  get connected(): boolean {
    return this.isConnected;
  }

  getVehicles(): Vehicle[] {
    return [...this.vehicles.values()];
  }

  getBatteryLevel(vehicleId: string): number | null | undefined {
    return this.vehicles.get(vehicleId)?.batteryLevel;
  }

  /** Replaces the current connection; `null` disconnects. Throws when MQTT.js rejects the settings. */
  configure(settings: BrokerSettings | null): void {
    const previous = this.mqttClient;
    this.mqttClient = null;
    this.vehicles.clear();
    previous?.end(true);
    this.setConnected(false);
    if (!settings) return;

    let client: MqttClient;
    try {
      client = this.connect({
        ...brokerConnectionOptions(settings),
        reconnectPeriod: RECONNECT_PERIOD_MS,
        // Without this, one refused login stops MQTT.js from ever reconnecting.
        reconnectOnConnackError: true,
        // Subscribing on every connect replaces MQTT.js's own resubscription.
        resubscribe: false,
      });
    } catch (error) {
      throw sanitizeConnectionError(error, settings);
    }
    this.mqttClient = client;

    // A replaced client can still emit while closing, so its listeners stay attached but inert.
    const whenCurrent = <Args extends unknown[]>(listener: (...args: Args) => void) => (...args: Args) => {
      if (this.mqttClient === client) listener(...args);
    };
    const fail = (error: Error) => {
      this.emit("failure", sanitizeConnectionError(error, settings));
    };

    client.on("connect", whenCurrent(() => {
      client.subscribe(TOPICS, whenCurrent((error: Error | null) => {
        if (error) fail(error);
        else this.setConnected(true);
      }));
    }));
    client.on("message", whenCurrent((topic: string, payload: Buffer) => {
      this.handleMessage(topic, payload.toString());
    }));
    client.on("close", whenCurrent(() => this.setConnected(false)));
    client.on("error", whenCurrent(fail));
  }

  private setConnected(connected: boolean): void {
    if (this.isConnected === connected) return;
    this.isConnected = connected;
    this.emit("connection", connected);
  }

  private handleMessage(topic: string, payload: string): void {
    const match = TOPIC_PATTERN.exec(topic);
    if (!match) return;
    const [, id, property] = match;

    let vehicle = this.vehicles.get(id);
    if (!vehicle) {
      vehicle = { id, name: `Tesla ${id}` };
      this.vehicles.set(id, vehicle);
    }

    if (property === "display_name") {
      vehicle.name = payload.trim() || `Tesla ${id}`;
      return;
    }
    const level = parseBatteryLevel(payload);
    if (level === undefined) return;
    vehicle.batteryLevel = level;
    this.emit("battery", id, level);
  }
}
