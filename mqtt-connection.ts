import { isIP } from "node:net";
import mqtt, { type IClientOptions, type MqttClient } from "mqtt";

export type BrokerSettings = {
  host: string;
  port: number;
  username: string;
  password: string;
  tls: boolean;
  caCertificate: string;
};

export type MqttConnect = (options: IClientOptions) => MqttClient;

const CONNECTION_TIMEOUT_MS = 10_000;

function isValidHost(host: string): boolean {
  if (!host || host.includes("://") || /[/?#@\\]/.test(host)) return false;
  for (const character of host) {
    const code = character.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  if (isIP(host)) return true;
  if (host.includes(":") || host.length > 253) return false;

  const labels = host.replace(/\.$/, "").split(".");
  return labels.every((label) => (
    label.length > 0
    && label.length <= 63
    && /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label)
  ));
}

export function sanitizeConnectionError(error: unknown, settings: BrokerSettings): Error {
  let message = error instanceof Error ? error.message : "MQTT connection failed.";
  for (const secret of [settings.username, settings.password, settings.caCertificate]) {
    if (secret) message = message.split(secret).join("[redacted]");
  }
  return new Error(message || "MQTT connection failed.");
}
function discardMqttLog(): void {}

export function parseBrokerSettings(value: unknown): BrokerSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Broker settings are invalid.");
  }

  const input = value as Record<string, unknown>;
  const rawHost = typeof input.host === "string" ? input.host.trim() : "";
  const host = rawHost.startsWith("[") && rawHost.endsWith("]")
    ? rawHost.slice(1, -1)
    : rawHost;

  if (!isValidHost(host)) {
    throw new Error("Broker host must be a hostname or IP address.");
  }
  if (typeof input.port !== "number" || !Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new Error("Broker port must be an integer between 1 and 65535.");
  }
  if (typeof input.username !== "string" || typeof input.password !== "string") {
    throw new Error("Broker username and password must be strings.");
  }
  if (typeof input.tls !== "boolean") {
    throw new Error("TLS setting must be a boolean.");
  }
  if (typeof input.caCertificate !== "string") {
    throw new Error("CA certificate must be a string.");
  }

  return {
    host,
    port: input.port,
    username: input.username,
    password: input.password,
    tls: input.tls,
    caCertificate: input.caCertificate,
  };
}

export function brokerConnectionOptions(settings: BrokerSettings): IClientOptions {
  return {
    protocol: settings.tls ? "mqtts" : "mqtt",
    host: settings.host,
    port: settings.port,
    username: settings.username,
    password: settings.password,
    log: discardMqttLog,
    connectTimeout: CONNECTION_TIMEOUT_MS,
    ...(settings.tls ? { rejectUnauthorized: true } : {}),
    ...(settings.tls && settings.caCertificate ? { ca: settings.caCertificate } : {}),
  };
}

export function testMqttConnection(
  settings: BrokerSettings,
  connect: MqttConnect = mqtt.connect,
  timeoutMs = CONNECTION_TIMEOUT_MS,
): Promise<void> {
  const options: IClientOptions = {
    ...brokerConnectionOptions(settings),
    reconnectPeriod: 0,
    connectTimeout: timeoutMs,
  };

  let client: MqttClient;
  try {
    client = connect(options);
  } catch (error) {
    return Promise.reject(sanitizeConnectionError(error, settings));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let onConnect: () => void;
    let onError: (error: Error) => void;
    let onClose: () => void;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      client.removeListener("connect", onConnect);
      client.removeListener("error", onError);
      client.removeListener("close", onClose);

      let failure = error;
      try {
        client.end(true);
      } catch (closeError) {
        if (!failure) failure = sanitizeConnectionError(closeError, settings);
      }

      if (failure) {
        reject(sanitizeConnectionError(failure, settings));
      } else {
        resolve();
      }
    };
    onConnect = () => finish();
    onError = (error) => finish(error);
    onClose = () => finish(new Error("Broker closed the connection before acknowledging it."));

    client.once("connect", onConnect);
    client.once("error", onError);
    client.once("close", onClose);
  });
}
