import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type TeslaMateApp from "../../app.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

export default class VehicleDevice extends Homey.Device {

  get vehicleId(): string {
    return this.getData().id;
  }

  public override async onInit() {
    this.sync();
  }

  /** Applies the shared client's current state. The driver calls this whenever that state changes. */
  public sync(): void {
    const { teslaMate } = this.homey.app as TeslaMateApp;
    const availability = teslaMate.connected
      ? this.setAvailable()
      : this.setUnavailable("Not connected to the MQTT broker.");
    availability.catch(this.error);

    const batteryLevel = teslaMate.getBatteryLevel(this.vehicleId);
    if (batteryLevel !== undefined) {
      this.setCapabilityValue("measure_battery", batteryLevel).catch(this.error);
    }
  }

}
