#!/usr/bin/env node
/**
 * Registers Discord launch commands and optionally posts the roadmap channel button.
 * Reads secrets from the environment. Never prints token values.
 *
 * Usage:
 *   node scripts/setup-discord.mjs register
 *   node scripts/setup-discord.mjs post-button
 *   node scripts/setup-discord.mjs all
 */

const API = "https://discord.com/api/v10";
const ENTRY_POINT_TYPE = 4;
const CHAT_INPUT_TYPE = 1;
const DISCORD_LAUNCH_ACTIVITY = 2;
const BUTTON_CUSTOM_ID = "open_roadmap";

function env(name, fallback = "") {
  return (process.env[name] ?? fallback).trim();
}

function requireEnv(name) {
  const value = env(name);
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

async function discord(pathname, { method = "GET", body } = {}) {
  const token = requireEnv("DISCORD_BOT_TOKEN");
  const response = await fetch(`${API}${pathname}`, {
    method,
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text.slice(0, 200) };
    }
  }
  if (!response.ok) {
    const message = payload?.message || `HTTP ${response.status}`;
    throw new Error(`Discord API ${method} ${pathname} failed: ${message}`);
  }
  return payload;
}

async function registerCommands() {
  const clientId = requireEnv("DISCORD_CLIENT_ID");
  const guildId = env("DISCORD_GUILD_ID", "1535651561852903516");

  const globalCommands = await discord(`/applications/${clientId}/commands`);
  const entryPoint = (globalCommands ?? []).find((command) => command.type === ENTRY_POINT_TYPE);

  if (!entryPoint) {
    console.log(
      "No Entry Point command found. Enable Activities in the Developer Portal first; Discord then creates the default Launch command.",
    );
  } else {
    const updated = await discord(`/applications/${clientId}/commands/${entryPoint.id}`, {
      method: "PATCH",
      body: {
        name: "roadmap",
        description: "Launch Project Icarus: Rebirth Development Roadmap",
        handler: DISCORD_LAUNCH_ACTIVITY,
      },
    });
    console.log(
      `Updated Entry Point command to /${updated.name} with DISCORD_LAUNCH_ACTIVITY.`,
    );
  }

  const existingGuild = await discord(`/applications/${clientId}/guilds/${guildId}/commands`);
  const owned = new Set(["roadmap", "roadmap-summary"]);
  const kept = (existingGuild ?? []).filter((command) => !owned.has(command.name));
  const next = [
    ...kept.map((command) => ({
      name: command.name,
      description: command.description,
      type: command.type ?? CHAT_INPUT_TYPE,
      options: command.options,
    })),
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
  ];

  const registered = await discord(`/applications/${clientId}/guilds/${guildId}/commands`, {
    method: "PUT",
    body: next,
  });
  const names = new Set((registered ?? []).map((command) => command.name));
  console.log(
    names.has("roadmap") && names.has("roadmap-summary")
      ? `Registered guild slash commands /roadmap and /roadmap-summary on guild ${guildId}.`
      : "Guild command registration completed, but both roadmap commands were not returned.",
  );
  console.log(
    "Slash command and button launches need the Interactions Endpoint URL set to APP_BASE_URL/api/interactions.",
  );
}

async function postButton() {
  const channelId = env("DISCORD_CHANNEL_ID", "1585692839818432592");
  const messages = await discord(`/channels/${channelId}/messages?limit=50`);
  const existing = (messages ?? []).find((message) =>
    (message.components ?? []).some((row) =>
      (row.components ?? []).some((component) => component.custom_id === BUTTON_CUSTOM_ID),
    ),
  );

  const payload = {
    content:
      "**PROJECT ICARUS: REBIRTH – DEVELOPMENT ROADMAP**\nOpen the live Trello roadmap inside Discord. This view is read-only.",
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            custom_id: BUTTON_CUSTOM_ID,
            label: "Open Development Roadmap",
          },
        ],
      },
    ],
  };

  if (existing) {
    await discord(`/channels/${channelId}/messages/${existing.id}`, {
      method: "PATCH",
      body: payload,
    });
    console.log(`Updated existing roadmap button message ${existing.id} in channel ${channelId}.`);
  } else {
    const created = await discord(`/channels/${channelId}/messages`, {
      method: "POST",
      body: payload,
    });
    console.log(`Posted roadmap button message ${created.id} in channel ${channelId}.`);
  }
  console.log(
    "The button launches the Activity only after Interactions Endpoint URL is set and this service can verify Discord signatures.",
  );
}

const command = process.argv[2] || "all";

try {
  if (command === "register") {
    await registerCommands();
  } else if (command === "post-button") {
    await postButton();
  } else if (command === "all") {
    await registerCommands();
    await postButton();
  } else {
    throw new Error("Usage: node scripts/setup-discord.mjs [register|post-button|all]");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
