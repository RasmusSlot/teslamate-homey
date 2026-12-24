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

const NO_RESPONSE = "The broker did not respond in time. Check the host and port, and that no firewall blocks the connection.";
const UNREACHABLE = "The broker cannot be reached. Check the host and that Homey is on a network with access to it.";
const UNKNOWN_HOST = "The broker's hostname was not found. Check the host, or use its IP address.";
const CLOSED = "The broker closed the connection. Check the port and whether TLS should be on or off.";
const NO_TLS = "The secure connection failed. Check that the broker uses TLS on this port.";
const UNTRUSTED = "The broker's certificate is not trusted. Add the CA certificate that signed it.";
const LOGIN_REFUSED = "The broker refused the login. Check the username and password.";

/** Explanations by Node.js error code or MQTT return code. */
const ERROR_MESSAGES = new Map<unknown, string>([
  ["ECONNREFUSED", "The broker refused the connection. Check the host and port, and that the broker accepts connections from your network."],
  ["ENOTFOUND", UNKNOWN_HOST],
  ["EAI_AGAIN", UNKNOWN_HOST],
  ["EHOSTUNREACH", UNREACHABLE],
  ["ENETUNREACH", UNREACHABLE],
  ["ETIMEDOUT", NO_RESPONSE],
  ["ECONNRESET", CLOSED],
  ["EPROTO", NO_TLS],
  ["ERR_SSL_WRONG_VERSION_NUMBER", NO_TLS],
  ["DEPTH_ZERO_SELF_SIGNED_CERT", UNTRUSTED],
  ["SELF_SIGNED_CERT_IN_CHAIN", UNTRUSTED],
  ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", UNTRUSTED],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", UNTRUSTED],
  ["CERT_HAS_EXPIRED", "The broker's certificate has expired."],
  ["ERR_TLS_CERT_ALTNAME_INVALID", "The broker's certificate is for a different hostname. Use the hostname in the certificate as the host."],
  [4, LOGIN_REFUSED],
  [5, LOGIN_REFUSED],
]);

/** Explains common errors. Others keep their own message, without credentials. */
export function describeConnectionError(error: unknown, settings: BrokerSettings): Error {
  const explanation = ERROR_MESSAGES.get((error as { code?: unknown } | null)?.code);
  if (explanation) return new Error(explanation);

  let message = error instanceof Error ? error.message : "";
  // MQTT.js gives its own timeout no error code.
  if (message === "connack timeout") return new Error(NO_RESPONSE);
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
    return Promise.reject(describeConnectionError(error, settings));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let onConnect: () => void;
    let onError: (error: Error) => void;
    let onClose: () => void;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      client.removeListener("connect", onConnect);
      client.removeListener("error", onError);
      client.removeListener("close", onClose);

      let failure = error;
      try {
        client.end(true);
      } catch (closeError) {
        failure ??= closeError;
      }

      if (failure) {
        reject(describeConnectionError(failure, settings));
      } else {
        resolve();
      }
    };
    onConnect = () => finish();
    onError = (error) => finish(error);
    onClose = () => finish({ code: "ECONNRESET" });

    client.once("connect", onConnect);
    client.once("error", onError);
    client.once("close", onClose);
  });
}
