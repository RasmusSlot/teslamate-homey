import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type TeslaMateApp from "../../app.js";
import type VehicleDevice from "./device.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

export default class VehicleDriver extends Homey.Driver {

  public override async onInit() {
    const { teslaMate } = this.homey.app as TeslaMateApp;

    teslaMate.on("connection", () => {
      for (const device of this.getDevices() as VehicleDevice[]) device.sync();
    });
    teslaMate.on("state", (vehicleId, change) => {
      for (const device of this.getDevices() as VehicleDevice[]) {
        if (device.vehicleId === vehicleId) device.applyState(change);
      }
    });
  }

  public override async onPairListDevices() {
    const { teslaMate } = this.homey.app as TeslaMateApp;
    if (!teslaMate.connected) {
      throw new Error("Not connected to the MQTT broker. Check the broker settings in the TeslaMate app settings.");
    }

    return teslaMate.getVehicles().map(({ id, name }) => ({ name, data: { id } }));
  }

}
