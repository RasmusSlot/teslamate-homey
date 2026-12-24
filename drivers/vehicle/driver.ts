import Homey from "homey";
/* eslint-disable import/no-unresolved, import/extensions, node/no-missing-import -- TypeScript emits .js files from .ts sources. */
import type TeslaMateApp from "../../app.js";
import { droppedBelow, isSameGeofence, type BatteryDrop } from "../../vehicle-events.js";
import type VehicleDevice from "./device.js";
/* eslint-enable import/no-unresolved, import/extensions, node/no-missing-import */

/** Icon files in ./assets by TeslaMate model. Other models get the driver's own icon. */
const MODEL_ICONS = new Map([
  ["S", "/model-s.svg"],
  ["3", "/model-3.svg"],
  ["X", "/model-x.svg"],
  ["Y", "/model-y.svg"],
  ["Cybertruck", "/cybertruck.svg"],
]);

/** Yes/no Flow condition cards and the capability they check. */
const CONDITION_CAPABILITIES = {
  is_locked: "vehicle_locked",
  has_doors_open: "doors_open",
  has_windows_open: "windows_open",
  is_climate_on: "climate_on",
};

export default class VehicleDriver extends Homey.Driver {

  public override async onInit() {
    this.registerFlowCards();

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

  private registerFlowCards(): void {
    const { flow } = this.homey;

    flow.getDeviceTriggerCard("battery_dropped_below").registerRunListener(
      (args: { level: number }, state: BatteryDrop) => droppedBelow(state, args.level),
    );
    for (const card of ["geofence_entered", "geofence_left"]) {
      flow.getDeviceTriggerCard(card).registerRunListener(
        (args: { geofence: string }, state: { geofence: string }) => isSameGeofence(state.geofence, args.geofence),
      );
    }

    flow.getConditionCard("is_at_geofence").registerRunListener(
      (args: { device: VehicleDevice; geofence: string }) => (
        isSameGeofence(args.device.getCapabilityValue("geofence"), args.geofence)
      ),
    );
    for (const [card, capability] of Object.entries(CONDITION_CAPABILITIES)) {
      flow.getConditionCard(card).registerRunListener((args: { device: VehicleDevice }) => {
        const value: boolean | null = args.device.getCapabilityValue(capability);
        // Answering false would make the inverted card, such as "is unlocked", true.
        if (value === null) throw new Error("TeslaMate has not reported this value.");
        return value;
      });
    }
  }

  public override async onPairListDevices() {
    const { teslaMate } = this.homey.app as TeslaMateApp;
    if (!teslaMate.connected) {
      throw new Error("Not connected to the MQTT broker. Check the broker settings in the TeslaMate app settings.");
    }

    return teslaMate.getVehicles().map(({ id, name, model }) => {
      const icon = model === null ? undefined : MODEL_ICONS.get(model);
      return { name, data: { id }, ...(icon ? { icon } : {}) };
    });
  }

}
