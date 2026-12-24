import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type TeslaMateApp from "../../app.js";
import type { VehicleState } from "../../teslamate-client.js";
import { VehicleEvents, type VehicleEvent } from "../../vehicle-events.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const CAPABILITIES: Record<keyof VehicleState, string> = {
  batteryLevel: "measure_battery",
  chargingState: "ev_charging_state",
  rangeKm: "measure_range",
  geofence: "geofence",
  latitude: "latitude",
  longitude: "longitude",
  locked: "vehicle_locked",
  doorsOpen: "doors_open",
  windowsOpen: "windows_open",
  climateOn: "climate_on",
  insideTemperature: "measure_inside_temperature",
  outsideTemperature: "measure_outside_temperature",
  odometerKm: "measure_odometer",
};

export default class VehicleDevice extends Homey.Device {

  /** Set once onInit has added missing capabilities; state changes before that are covered by its sync. */
  private events: VehicleEvents | null = null;

  get vehicleId(): string {
    return this.getData().id;
  }

  public override async onInit() {
    // Devices paired with an earlier app version lack the capabilities added since.
    for (const capability of Object.values(CAPABILITIES)) {
      if (!this.hasCapability(capability)) await this.addCapability(capability);
    }
    // Homey keeps capability values across restarts, so changes made meanwhile still start Flows.
    this.events = new VehicleEvents({
      batteryLevel: this.getCapabilityValue(CAPABILITIES.batteryLevel),
      chargingState: this.getCapabilityValue(CAPABILITIES.chargingState),
      geofence: this.getCapabilityValue(CAPABILITIES.geofence),
    });
    this.sync();
  }

  /** Applies the connection status and the vehicle's full state. */
  public sync(): void {
    const { teslaMate } = this.homey.app as TeslaMateApp;
    const availability = teslaMate.connected
      ? this.setAvailable()
      : this.setUnavailable("Not connected to the MQTT broker.");
    availability.catch(this.error);

    // Keep the last known values while disconnected or when the broker has nothing about this car.
    const vehicle = teslaMate.connected ? teslaMate.getVehicle(this.vehicleId) : undefined;
    if (vehicle) this.applyState(vehicle.state);
  }

  public applyState(change: Partial<VehicleState>): void {
    if (!this.events) return;
    const events = this.events.update(change);
    const updates = Object.entries(change).map(([property, value]) => (
      this.setCapabilityValue(CAPABILITIES[property as keyof VehicleState], value).catch(this.error)
    ));
    if (events.length > 0) this.startFlows(events, updates).catch(this.error);
  }

  private async startFlows(events: VehicleEvent[], updates: Promise<void>[]): Promise<void> {
    // Flows can use the vehicle's values, so update those first.
    await Promise.all(updates);
    for (const event of events) {
      const { card, tokens, state } = { tokens: {}, state: {}, ...event };
      await this.homey.flow.getDeviceTriggerCard(card).trigger(this, tokens, state);
    }
  }

}
