import { config } from "./config.js";
import { log } from "./log.js";

const DISCORD_API = "https://discord.com/api/v10";
const CHAT_INPUT_TYPE = 1;
export const ROADMAP_GUILD_ID = "1535651561852903516";

export const GUILD_COMMANDS = [
  {
    name: "roadmap",
    description: "Open Project Icarus: Rebirth Development Roadmap",
    type: CHAT_INPUT_TYPE,
  },
  {
    name: "roadmap-summary",
    description: "Post a readable summary of the live Trello roadmap",
    type: CHAT_INPUT_TYPE,
  },
] as const;

type DiscordCommand = {
  name?: string;
  description?: string;
  type?: number;
  options?: unknown;
};

async function discord(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);
  try {
    const response = await fetch(`${DISCORD_API}${pathname}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bot ${config.discordBotToken}`,
        "Content-Type": "application/json",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const message =
        payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
          ? payload.message
          : `HTTP ${response.status}`;
      throw new Error(`Discord API ${init.method ?? "GET"} ${pathname} failed: ${message}`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

export async function registerGuildCommands(): Promise<void> {
  if (!config.discordBotToken) {
    log.info("discord_command_registration_skipped", { reason: "DISCORD_BOT_TOKEN is not set" });
    return;
  }
  if (!config.discordClientId) {
    log.warn("discord_command_registration_skipped", { reason: "DISCORD_CLIENT_ID is not set" });
    return;
  }

  const guildId = ROADMAP_GUILD_ID;
  const existing = (await discord(
    `/applications/${config.discordClientId}/guilds/${guildId}/commands`,
  )) as DiscordCommand[] | null;

  const owned = new Set(GUILD_COMMANDS.map((command) => command.name));
  const kept = (existing ?? [])
    .filter((command) => command.name && !owned.has(command.name as (typeof GUILD_COMMANDS)[number]["name"]))
    .map((command) => ({
      name: command.name,
      description: command.description,
      type: command.type ?? CHAT_INPUT_TYPE,
      options: command.options,
    }));

  const registered = (await discord(`/applications/${config.discordClientId}/guilds/${guildId}/commands`, {
    method: "PUT",
    body: [...kept, ...GUILD_COMMANDS],
  })) as DiscordCommand[] | null;

  const names = (registered ?? []).map((command) => command.name).filter(Boolean);
  log.info("discord_guild_commands_registered", {
    guildId,
    commands: names,
  });
}
