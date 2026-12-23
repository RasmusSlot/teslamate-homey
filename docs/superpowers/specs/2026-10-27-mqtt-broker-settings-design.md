# MQTT Broker Settings and Connection Test

## Goal

Allow a Homey user to configure MQTT broker connection settings for the TeslaMate app and verify those settings with an explicit test. The test is temporary and does not establish an ongoing subscription.

## Current state

`settings/index.html` currently exposes only `username` and `password`, persisted with the Homey settings view API. The app has no MQTT client, MQTT connection lifecycle, or API routes. The app runs locally with Homey SDK v3 and TypeScript.

## User-facing settings

Add these fields to the settings page:

- Broker host.
- Broker port.
- Username and password.
- TLS enabled toggle.
- Optional trusted CA certificate in PEM form, used when TLS is enabled to trust self-signed broker server certificates.

Load and save all settings through the existing Homey settings mechanism. The connection test uses the current values in the form and does not require saving first. Save and test remain separate actions. A self-signed server certificate is supported by trusting its PEM certificate/CA; TLS certificate-chain and hostname validation remain enabled. Do not support client-certificate authentication (mTLS) in this change.

## Connection test

The settings page calls a protected Homey app API endpoint using `Homey.api`. The endpoint receives the current form values and creates a one-shot MQTT connection using an MQTT client library. Use `mqtt://` without TLS and `mqtts://` with TLS, applying the optional CA certificate only for TLS. Report success only after MQTT connection acknowledgement. On success, failure, or timeout, close the temporary client and release its timer/listeners. Do not publish, subscribe, or retain a connection after the test.

The API validates required host/port and input shape, uses a bounded connection timeout, and returns an unambiguous success/failure result for the settings UI. Do not log credentials or CA contents; do not include the password in responses. Preserve normal TLS verification and hostname checks; never use `rejectUnauthorized: false`.

## App integration

Add the MQTT client as a runtime dependency. Define a protected POST route in `.homeycompose/app.json` and implement it in the TypeScript API module expected by Homey SDK v3. The generated `app.json` should remain generated from the compose manifest. The existing username/password key names should remain compatible; new settings use stable, explicit broker/TLS keys.

## Acceptance criteria

1. The settings page loads and saves broker host, port, username, password, TLS state, and optional CA PEM.
2. A test uses unsaved form values, shows success only after the MQTT handshake, and gives useful failure feedback without leaking the password.
3. TLS verifies the broker certificate and hostname. A supplied trusted CA PEM permits a self-signed broker certificate; invalid/untrusted certificates fail.
4. Test clients are closed after every outcome, including timeout and connection errors; no subscribe/publish or persistent connection occurs.
5. Existing username/password settings remain usable, and unrelated worktree changes are not included in this feature.

## Verification plan

Run build and lint checks, Homey app validation if available, and behavioral smoke scenarios against a local MQTT broker: plain MQTT success, trusted-CA TLS success, untrusted TLS rejection, wrong credentials, unreachable broker/timeout, and clean disconnect. Confirm the settings page invokes the API with unsaved values and presents the API result.
