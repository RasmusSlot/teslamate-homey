# TeslaMate Homey
## MQTT broker settings

Configure the broker host and port, username, and password in the app settings. The port defaults to `1883`. Enable TLS to use an encrypted connection. If the broker uses a self-signed server certificate, provide its trusted CA certificate in PEM format; certificate-chain and hostname verification stay enabled. Client-certificate authentication (mTLS) is not supported.

**Save changes** persists the settings. **Test connection** checks the values currently in the form, including unsaved edits. The test succeeds after the broker acknowledges the MQTT connection, then closes the temporary client. It does not publish, subscribe, or leave a persistent connection open.
