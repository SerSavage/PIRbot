const ALLOWED_BOARD_SHORTLINK = "6gUStDgE";

function read(name: string): string {
  return (process.env[name] ?? "").trim();
}

function requiredBoardId(): string {
  const value = read("TRELLO_BOARD_ID") || ALLOWED_BOARD_SHORTLINK;
  if (value !== ALLOWED_BOARD_SHORTLINK) {
    throw new Error(
      `TRELLO_BOARD_ID must be the public board shortlink ${ALLOWED_BOARD_SHORTLINK}`,
    );
  }
  return value;
}

export const config = {
  port: Number.parseInt(read("PORT") || "3000", 10),
  nodeEnv: read("NODE_ENV") || "development",
  discordClientId: read("DISCORD_CLIENT_ID"),
  discordClientSecret: read("DISCORD_CLIENT_SECRET"),
  discordBotToken: read("DISCORD_BOT_TOKEN"),
  discordPublicKey: read("DISCORD_PUBLIC_KEY"),
  discordGuildId: read("DISCORD_GUILD_ID") || "1535651561852903516",
  discordChannelId: read("DISCORD_CHANNEL_ID") || "1585692839818432592",
  trelloApiKey: read("TRELLO_API_KEY"),
  trelloApiToken: read("TRELLO_API_TOKEN"),
  trelloBoardId: requiredBoardId(),
  appBaseUrl: read("APP_BASE_URL"),
  cacheTtlMs: 60_000,
  trelloTimeoutMs: 10_000,
  discordTimeoutMs: 10_000,
  mediaTimeoutMs: 10_000,
  mediaMaxBytes: 5 * 1024 * 1024,
};

export const TRELLO_BOARD_SHORT_URL = `https://trello.com/b/${encodeURIComponent(config.trelloBoardId)}`;
export const TRELLO_BOARD_URL = `${TRELLO_BOARD_SHORT_URL}/project-icarus-rebirth-development-roadmap`;

export const ACTIVITY_TITLE = "PROJECT ICARUS: REBIRTH – DEVELOPMENT ROADMAP";

export function trelloAuthConfigured(): boolean {
  return Boolean(config.trelloApiKey && config.trelloApiToken);
}

export function discordOAuthConfigured(): boolean {
  return Boolean(config.discordClientId && config.discordClientSecret);
}
