import { EventEmitter } from "node:events";
import mqtt, { type MqttClient } from "mqtt";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits mqtt-connection.js from mqtt-connection.ts. */
import {
  brokerConnectionOptions,
  describeConnectionError,
  type BrokerSettings,
  type MqttConnect,
} from "./mqtt-connection.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

/** Values of Homey's `ev_charging_state` capability that a Tesla can be in. */
export type ChargingState = "plugged_in_charging" | "plugged_in_paused" | "plugged_in" | "plugged_out";

/** `null` means unknown. */
export type VehicleState = {
  batteryLevel: number | null;
  chargingState: ChargingState | null;
  rangeKm: number | null;
  geofence: string | null;
  latitude: number | null;
  longitude: number | null;
  locked: boolean | null;
  doorsOpen: boolean | null;
  windowsOpen: boolean | null;
  climateOn: boolean | null;
  insideTemperature: number | null;
  outsideTemperature: number | null;
  odometerKm: number | null;
};

const UNKNOWN_STATE: Readonly<VehicleState> = {
  batteryLevel: null,
  chargingState: null,
  rangeKm: null,
  geofence: null,
  latitude: null,
  longitude: null,
  locked: null,
  doorsOpen: null,
  windowsOpen: null,
  climateOn: null,
  insideTemperature: null,
  outsideTemperature: null,
  odometerKm: null,
};

export type Vehicle = {
  id: string;
  name: string;
  /** "S", "3", "X", "Y" or "Cybertruck"; `null` when unknown. */
  model: string | null;
  state: VehicleState;
};

type TeslaMateEvents = {
  connection: [connected: boolean];
  /** Only emitted while connected; read `getVehicle` after a `connection` event. */
  state: [vehicleId: string, change: Partial<VehicleState>];
  failure: [error: Error];
};

const RECONNECT_PERIOD_MS = 10_000;
/** Brokers don't mark the end of retained messages, so allow them this long to arrive. */
const RETAINED_SETTLE_MS = 1_000;

const CHARGING_STATES = new Map<string, ChargingState>([
  ["Starting", "plugged_in_charging"],
  ["Charging", "plugged_in_charging"],
  ["Stopped", "plugged_in_paused"],
  ["Complete", "plugged_in"],
  ["NoPower", "plugged_in"],
  ["Disconnected", "plugged_out"],
]);

/** Returns `undefined` for malformed payloads, which are ignored. */
type StateParser = (payload: string) => Partial<VehicleState> | undefined;

function numberParser(property: keyof VehicleState, min: number, max: number): StateParser {
  return (payload) => {
    if (payload === "") return { [property]: null };
    if (!/^-?\d+(\.\d+)?$/.test(payload)) return undefined;
    const value = Number(payload);
    return value >= min && value <= max ? { [property]: value } : undefined;
  };
}

function booleanParser(property: keyof VehicleState): StateParser {
  return (payload) => {
    if (payload === "") return { [property]: null };
    if (payload !== "true" && payload !== "false") return undefined;
    return { [property]: payload === "true" };
  };
}

function parseLocation(payload: string): Partial<VehicleState> | undefined {
  let location: { latitude?: unknown; longitude?: unknown } | null;
  try {
    location = JSON.parse(payload);
  } catch {
    return undefined;
  }
  const latitude = location?.latitude;
  const longitude = location?.longitude;
  if (typeof latitude !== "number" || Math.abs(latitude) > 90) return undefined;
  if (typeof longitude !== "number" || Math.abs(longitude) > 180) return undefined;
  return { latitude, longitude };
}

/** Parsers by topic name. TeslaMate publishes an empty payload for "no value". */
const STATE_PARSERS = new Map<string, StateParser>([
  ["battery_level", numberParser("batteryLevel", 0, 100)],
  ["rated_battery_range_km", numberParser("rangeKm", 0, Infinity)],
  ["charging_state", (payload) => ({ chargingState: CHARGING_STATES.get(payload) ?? null })],
  ["geofence", (payload) => ({ geofence: payload || null })],
  ["location", parseLocation],
  ["locked", booleanParser("locked")],
  ["doors_open", booleanParser("doorsOpen")],
  ["windows_open", booleanParser("windowsOpen")],
  ["is_climate_on", booleanParser("climateOn")],
  ["inside_temp", numberParser("insideTemperature", -100, 100)],
  ["outside_temp", numberParser("outsideTemperature", -100, 100)],
  ["odometer", numberParser("odometerKm", 0, Infinity)],
]);

const TOPICS = ["display_name", "model", ...STATE_PARSERS.keys()].map((property) => `teslamate/cars/+/${property}`);
const TOPIC_PATTERN = /^teslamate\/cars\/([^/]+)\/([^/]+)$/;

/** Holds the app's single broker connection and the latest state of every TeslaMate vehicle. */
export class TeslaMateClient extends EventEmitter<TeslaMateEvents> {
  private mqttClient: MqttClient | null = null;
  private vehicles = new Map<string, Vehicle>();
  private isConnected = false;
  private settleTimer: NodeJS.Timeout | undefined;

  constructor(private readonly connect: MqttConnect = mqtt.connect) {
    super();
  }

  get connected(): boolean {
    return this.isConnected;
  }

  getVehicles(): Vehicle[] {
    return [...this.vehicles.values()];
  }

  getVehicle(vehicleId: string): Vehicle | undefined {
    return this.vehicles.get(vehicleId);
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
      throw describeConnectionError(error, settings);
    }
    this.mqttClient = client;

    // A replaced client can still emit while closing, so its listeners stay attached but inert.
    const whenCurrent = <Args extends unknown[]>(listener: (...args: Args) => void) => (...args: Args) => {
      if (this.mqttClient === client) listener(...args);
    };
    const fail = (error: Error) => {
      this.emit("failure", describeConnectionError(error, settings));
    };

    client.on("connect", whenCurrent(() => {
      // Values cleared while disconnected have no retained message, so rebuild from scratch.
      this.vehicles.clear();
      client.subscribe(TOPICS, whenCurrent((error: Error | null) => {
        if (error) {
          fail(error);
          return;
        }
        clearTimeout(this.settleTimer);
        // eslint-disable-next-line homey-app/global-timers -- setConnected clears it, also when the app is destroyed.
        this.settleTimer = setTimeout(() => this.setConnected(true), RETAINED_SETTLE_MS);
      }));
    }));
    client.on("message", whenCurrent((topic: string, payload: Buffer) => {
      this.handleMessage(topic, payload.toString());
    }));
    client.on("close", whenCurrent(() => this.setConnected(false)));
    client.on("error", whenCurrent(fail));
  }

  private setConnected(connected: boolean): void {
    clearTimeout(this.settleTimer);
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
      // An empty payload deletes a retained topic, which is no sign of a car.
      if (payload === "") return;
      vehicle = {
        id,
        name: `Tesla ${id}`,
        model: null,
        state: { ...UNKNOWN_STATE },
      };
      this.vehicles.set(id, vehicle);
    }

    if (property === "display_name") {
      vehicle.name = payload.trim() || `Tesla ${id}`;
      return;
    }
    if (property === "model") {
      vehicle.model = payload || null;
      return;
    }
    const change = STATE_PARSERS.get(property)?.(payload);
    if (!change) return;
    Object.assign(vehicle.state, change);
    if (this.isConnected) this.emit("state", id, change);
  }
}
