import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type TeslaMateApp from "../../app.js";
import type { VehicleState } from "../../teslamate-client.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

const CAPABILITIES: Record<keyof VehicleState, string> = {
  batteryLevel: "measure_battery",
  chargingState: "ev_charging_state",
  rangeKm: "measure_range",
  geofence: "geofence",
  latitude: "latitude",
  longitude: "longitude",
};

export default class VehicleDevice extends Homey.Device {

  get vehicleId(): string {
    return this.getData().id;
  }

  public override async onInit() {
    // Devices paired with an earlier app version lack the capabilities added since.
    for (const capability of Object.values(CAPABILITIES)) {
      if (!this.hasCapability(capability)) await this.addCapability(capability);
    }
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
    for (const [property, value] of Object.entries(change)) {
      const capability = CAPABILITIES[property as keyof VehicleState];
      // Still missing while onInit upgrades an older device; it syncs afterwards.
      if (this.hasCapability(capability)) this.setCapabilityValue(capability, value).catch(this.error);
    }
  }

}
