/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type { VehicleState } from "./teslamate-client.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

type TrackedState = Pick<VehicleState, "batteryLevel" | "chargingState" | "geofence">;

export type BatteryDrop = { previous: number; current: number };

/** A run of one of the driver's Flow trigger cards. */
export type VehicleEvent =
  | { card: "charging_started" | "charging_stopped" }
  | { card: "geofence_entered" | "geofence_left"; tokens: { geofence: string }; state: { geofence: string } }
  | { card: "battery_dropped_below"; tokens: { battery: number }; state: BatteryDrop };

export function droppedBelow({ previous, current }: BatteryDrop, level: number): boolean {
  return previous >= level && current < level;
}

export function isSameGeofence(current: string | null, name: string): boolean {
  return current !== null && current.trim().toLowerCase() === name.trim().toLowerCase();
}

/** Turns changes in a vehicle's state into Flow events. */
export class VehicleEvents {
  private readonly known: TrackedState;

  constructor(initial: TrackedState) {
    this.known = { ...initial };
  }

  update(change: Partial<VehicleState>): VehicleEvent[] {
    const events: VehicleEvent[] = [];
    const { known } = this;

    // An unknown value says nothing about the car, so compare with the last known one.
    if (change.chargingState) {
      const wasCharging = known.chargingState === "plugged_in_charging";
      const isCharging = change.chargingState === "plugged_in_charging";
      if (known.chargingState && wasCharging !== isCharging) {
        events.push({ card: isCharging ? "charging_started" : "charging_stopped" });
      }
      known.chargingState = change.chargingState;
    }

    if (typeof change.batteryLevel === "number") {
      const previous = known.batteryLevel;
      const current = change.batteryLevel;
      if (previous !== null && current < previous) {
        events.push({ card: "battery_dropped_below", tokens: { battery: current }, state: { previous, current } });
      }
      known.batteryLevel = current;
    }

    // For the geofence, null does mean something: the car is outside all of them.
    if (change.geofence !== undefined && change.geofence !== known.geofence) {
      if (known.geofence !== null) {
        const geofence = { geofence: known.geofence };
        events.push({ card: "geofence_left", tokens: geofence, state: geofence });
      }
      if (change.geofence !== null) {
        const geofence = { geofence: change.geofence };
        events.push({ card: "geofence_entered", tokens: geofence, state: geofence });
      }
      known.geofence = change.geofence;
    }

    return events;
  }
}
