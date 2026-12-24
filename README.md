# TeslaMate Homey
## MQTT broker settings

Configure the broker host and port, username, and password in the app settings. The port defaults to `1883`. Enable TLS to use an encrypted connection. If the broker uses a self-signed server certificate, provide its trusted CA certificate in PEM format; certificate-chain and hostname verification stay enabled. Client-certificate authentication (mTLS) is not supported.

**Save changes** persists the settings and reconnects the app to the broker. **Test connection** checks the values currently in the form, including unsaved edits. The test succeeds after the broker acknowledges the MQTT connection, then closes the temporary client. It does not publish, subscribe, or leave a persistent connection open.

## Vehicles

Save working broker settings first, then add a **Vehicle** device in Homey. The app lists every car TeslaMate publishes under `teslamate/cars/<car id>/`; a custom `MQTT_NAMESPACE` is not supported. Each device becomes unavailable while the app is disconnected from the broker. The app reconnects automatically. Vehicles added with an earlier version get new values automatically.

Model S, 3, X, Y and Cybertruck get their own icon. Homey sets the icon when a vehicle is added, so remove and re-add a vehicle to change it.

| Value | Source |
| --- | --- |
| Battery | `battery_level` |
| Charging state | `charging_state`; a full battery or a charger without power shows as "Plugged in" |
| Range | `rated_battery_range_km` |
| Geofence | `geofence`; empty outside the geofences defined in TeslaMate |
| Latitude, longitude | `location` |
| Locked | `locked` |
| Doors open, windows open | `doors_open`, `windows_open`; yes when any of them is open |
| Climate | `is_climate_on` |
| Inside and outside temperature | `inside_temp`, `outside_temp` |
| Odometer | `odometer` |

These values are read-only: the app cannot control the car.

### Flow cards

- **When:** charging started or stopped, battery dropped below a level, arrived at or left a geofence, locked or unlocked, a door or window opened, all doors or windows closed, climate turned on or off, inside or outside temperature changed.
- **And:** is at a geofence, is locked, has doors open, has windows open, climate is on.

Homey adds its own cards for the battery level and charging state. Geofence names must match the names in TeslaMate; upper and lower case don't matter. If the car changed while Homey was offline, the charging, battery and geofence cards run once it reconnects.

Anyone with access to the vehicle in Homey can see its location. Homey 12.4.5 or later is required.
