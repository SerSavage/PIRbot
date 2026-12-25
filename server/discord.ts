import type { Request, Response } from "express";
import { verifyKey } from "discord-interactions";
import { config, discordOAuthConfigured } from "./config.js";
import { log } from "./log.js";
import { evaluateManualSummary, postRoadmapSummary } from "./summary-watch.js";

const INTERACTION_PING = 1;
const INTERACTION_COMMAND = 2;
const INTERACTION_COMPONENT = 3;
const RESPONSE_PONG = 1;
const RESPONSE_DEFERRED_CHANNEL_MESSAGE = 5;
const RESPONSE_LAUNCH_ACTIVITY = 12;
const EPHEMERAL_FLAG = 64;
const OPEN_ROADMAP_BUTTON = "open_roadmap";
const DISCORD_API = "https://discord.com/api/v10";

type DiscordInteraction = {
  type?: number;
  token?: string;
  application_id?: string;
  channel_id?: string;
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
    const channelId = interaction.channel_id ?? "";
    if (!applicationId || !token || !channelId) {
      res.status(400).json({ error: "Interaction is missing Discord callback details" });
      return;
    }

    // Defer privately first so an unchanged roadmap does not create a public channel message.
    res.json({ type: RESPONSE_DEFERRED_CHANNEL_MESSAGE, data: { flags: EPHEMERAL_FLAG } });
    void publishRoadmapSummary(applicationId, token, channelId);
    return;
  }

  res.status(400).json({ error: "Unsupported interaction" });
}

async function editOriginalReply(applicationId: string, token: string, content: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);
  try {
    const response = await fetch(
      `${DISCORD_API}/webhooks/${applicationId}/${token}/messages/@original`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          allowed_mentions: { parse: [] },
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      throw new Error(`Discord follow-up failed with HTTP ${response.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

function unchangedMessage(postedAt: string): string {
  const unix = Math.floor(Date.parse(postedAt) / 1000);
  if (!Number.isFinite(unix)) {
    return "The roadmap has not changed since the last summary.";
  }
  return `The roadmap has not changed. The last summary was posted <t:${unix}:f>.`;
}

async function publishRoadmapSummary(
  applicationId: string,
  token: string,
  channelId: string,
): Promise<void> {
  try {
    const decision = await evaluateManualSummary();
    if (decision.action === "unchanged") {
      await editOriginalReply(applicationId, token, unchangedMessage(decision.postedAt));
      return;
    }
    if (decision.action === "unavailable") {
      await editOriginalReply(
        applicationId,
        token,
        "The Trello roadmap is unavailable right now. No cached board is available.",
      );
      return;
    }
    if (!config.discordBotToken) {
      await editOriginalReply(
        applicationId,
        token,
        "The roadmap summary could not be posted because the bot token is not configured.",
      );
      return;
    }

    await postRoadmapSummary(channelId, false);
    await editOriginalReply(applicationId, token, "Posted the current roadmap summary.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Discord follow-up failed";
    log.error("roadmap_summary_publish_failed", { reason });
    try {
      await editOriginalReply(applicationId, token, "The roadmap summary could not be posted.");
    } catch (replyError) {
      const replyReason = replyError instanceof Error ? replyError.message : "reply failed";
      log.error("roadmap_summary_reply_failed", { reason: replyReason });
    }
  }
}
