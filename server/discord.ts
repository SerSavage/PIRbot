import type { Request, Response } from "express";
import { verifyKey } from "discord-interactions";
import { getRoadmap } from "./cache.js";
import { config, discordOAuthConfigured } from "./config.js";
import { log } from "./log.js";
import { buildRoadmapSummaryMessages } from "./summary.js";

const INTERACTION_PING = 1;
const INTERACTION_COMMAND = 2;
const INTERACTION_COMPONENT = 3;
const RESPONSE_PONG = 1;
const RESPONSE_DEFERRED_CHANNEL_MESSAGE = 5;
const RESPONSE_LAUNCH_ACTIVITY = 12;
const OPEN_ROADMAP_BUTTON = "open_roadmap";
const DISCORD_API = "https://discord.com/api/v10";

type DiscordInteraction = {
  type?: number;
  token?: string;
  application_id?: string;
  data?: {
    name?: string;
    custom_id?: string;
  };
};

export async function exchangeDiscordCode(code: string): Promise<string> {
  if (!discordOAuthConfigured()) {
    throw new Error("Discord OAuth is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);

  try {
    const body = new URLSearchParams({
      client_id: config.discordClientId,
      client_secret: config.discordClientSecret,
      grant_type: "authorization_code",
      code,
    });

    const response = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal,
    });

    const payload = (await response.json()) as { access_token?: string; error?: string };
    if (!response.ok || !payload.access_token) {
      log.warn("discord_token_exchange_failed", { status: response.status, error: payload.error });
      throw new Error("Discord token exchange failed");
    }
    return payload.access_token;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleInteractions(req: Request, res: Response): Promise<void> {
  if (!config.discordPublicKey) {
    res.status(503).json({ error: "Discord interactions are not configured" });
    return;
  }

  const signature = req.get("X-Signature-Ed25519") ?? "";
  const timestamp = req.get("X-Signature-Timestamp") ?? "";
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");

  const valid = await verifyKey(rawBody, signature, timestamp, config.discordPublicKey);
  if (!valid) {
    res.status(401).json({ error: "Invalid request signature" });
    return;
  }

  let interaction: DiscordInteraction;
  try {
    interaction = JSON.parse(rawBody.toString("utf8")) as DiscordInteraction;
  } catch {
    res.status(400).json({ error: "Invalid interaction payload" });
    return;
  }

  if (interaction.type === INTERACTION_PING) {
    res.json({ type: RESPONSE_PONG });
    return;
  }

  const commandName = interaction.data?.name;
  const customId = interaction.data?.custom_id;
  const launchFromCommand = interaction.type === INTERACTION_COMMAND && commandName === "roadmap";
  const launchFromButton =
    interaction.type === INTERACTION_COMPONENT && customId === OPEN_ROADMAP_BUTTON;

  if (launchFromCommand || launchFromButton) {
    res.json({ type: RESPONSE_LAUNCH_ACTIVITY });
    return;
  }

  if (interaction.type === INTERACTION_COMMAND && commandName === "roadmap-summary") {
    const applicationId = interaction.application_id || config.discordClientId;
    const token = interaction.token ?? "";
    if (!applicationId || !token) {
      res.status(400).json({ error: "Interaction is missing Discord callback details" });
      return;
    }

    // Public channel message. Do not set the ephemeral flag.
    res.json({ type: RESPONSE_DEFERRED_CHANNEL_MESSAGE });
    void publishRoadmapSummary(applicationId, token);
    return;
  }

  res.status(400).json({ error: "Unsupported interaction" });
}

async function discordWebhook(
  applicationId: string,
  token: string,
  pathname: string,
  method: "PATCH" | "POST",
  content: string,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);
  try {
    const response = await fetch(`${DISCORD_API}/webhooks/${applicationId}/${token}${pathname}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content,
        allowed_mentions: { parse: [] },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Discord follow-up failed with HTTP ${response.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function publishRoadmapSummary(applicationId: string, token: string): Promise<void> {
  let messages: string[];
  try {
    const payload = await getRoadmap();
    messages = buildRoadmapSummaryMessages({ kind: "board", payload });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Roadmap unavailable";
    log.warn("roadmap_summary_unavailable", { reason });
    messages = buildRoadmapSummaryMessages({ kind: "unavailable" });
  }

  try {
    const [first, ...rest] = messages;
    await discordWebhook(applicationId, token, "/messages/@original", "PATCH", first ?? "");
    for (const content of rest) {
      await discordWebhook(applicationId, token, "", "POST", content);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Discord follow-up failed";
    log.error("roadmap_summary_publish_failed", { reason });
  }
}
