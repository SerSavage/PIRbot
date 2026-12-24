type Level = "info" | "warn" | "error";

const SECRET_KEYS = [
  "token",
  "access_token",
  "refresh_token",
  "client_secret",
  "authorization",
  "key",
  "code",
  "DISCORD_BOT_TOKEN",
  "DISCORD_CLIENT_SECRET",
  "TRELLO_API_KEY",
  "TRELLO_API_TOKEN",
];

function redact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (SECRET_KEYS.some((secret) => key.toLowerCase().includes(secret.toLowerCase()))) {
        out[key] = "[redacted]";
      } else {
        out[key] = redact(nested);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    return value
      .replace(/([?&](?:key|token|access_token)=)[^&]+/gi, "$1[redacted]")
      .replace(/Bot\s+[A-Za-z0-9._-]+/g, "Bot [redacted]");
  }
  return value;
}

function write(level: Level, message: string, extra?: Record<string, unknown>): void {
  const line = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(extra ? (redact(extra) as Record<string, unknown>) : {}),
  };
  const encoded = JSON.stringify(line);
  if (level === "error") {
    console.error(encoded);
  } else if (level === "warn") {
    console.warn(encoded);
  } else {
    console.log(encoded);
  }
}

export const log = {
  info: (message: string, extra?: Record<string, unknown>) => write("info", message, extra),
  warn: (message: string, extra?: Record<string, unknown>) => write("warn", message, extra),
  error: (message: string, extra?: Record<string, unknown>) => write("error", message, extra),
};
