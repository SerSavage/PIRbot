import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { log } from "./log.js";
import { isBoardLinkPost, readLegacySummaryId, readSummaryComponentId } from "./summary.js";

const DISCORD_API = "https://discord.com/api/v10";

export type SummaryPostState = {
  fingerprint: string;
  postedAt: string;
  lastAutoPostAt: string | null;
  channelReadable: boolean;
};

type StoredState = {
  fingerprint?: string;
  postedAt?: string;
  lastAutoPostAt?: string | null;
};

type DiscordComponent = {
  custom_id?: string;
  components?: DiscordComponent[];
};

type DiscordMessage = {
  id?: string;
  content?: string;
  timestamp?: string;
  author?: { id?: string; bot?: boolean };
  components?: DiscordComponent[];
};

function readMessageFingerprint(message: DiscordMessage): string | null {
  for (const row of message.components ?? []) {
    for (const component of row.components ?? []) {
      const fingerprint = readSummaryComponentId(component.custom_id);
      if (fingerprint) {
        return fingerprint;
      }
    }
  }
  return readLegacySummaryId(message.content ?? "");
}

let memory: SummaryPostState | null = null;
let recovered = false;

function statePath(): string {
  return path.resolve(process.cwd(), "var/roadmap-summary-state.json");
}

async function discordGet(pathname: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);
  try {
    const response = await fetch(`${DISCORD_API}${pathname}`, {
      headers: { Authorization: `Bot ${config.discordBotToken}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Discord API GET ${pathname} failed: HTTP ${response.status}`);
    }
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

async function readStoredState(): Promise<StoredState | null> {
  try {
    const raw = await readFile(statePath(), "utf8");
    return JSON.parse(raw) as StoredState;
  } catch {
    return null;
  }
}

async function writeStoredState(state: SummaryPostState): Promise<void> {
  try {
    await mkdir(path.dirname(statePath()), { recursive: true });
    await writeFile(
      statePath(),
      JSON.stringify({
        fingerprint: state.fingerprint,
        postedAt: state.postedAt,
        lastAutoPostAt: state.lastAutoPostAt,
      }),
      "utf8",
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "state write failed";
    log.warn("roadmap_summary_state_write_failed", { reason });
  }
}

async function readLatestChannelSummary(): Promise<{ fingerprint: string; postedAt: string } | null> {
  const me = (await discordGet("/users/@me")) as { id?: string };
  const botId = me.id;
  if (!botId) {
    throw new Error("Discord bot identity was unavailable");
  }

  const messages = (await discordGet(
    `/channels/${config.discordChannelId}/messages?limit=100`,
  )) as DiscordMessage[];

  for (const message of messages ?? []) {
    if (message.author?.id !== botId) {
      continue;
    }
    const fingerprint = readMessageFingerprint(message);
    if (fingerprint && message.timestamp) {
      return { fingerprint, postedAt: message.timestamp };
    }
    if (message.timestamp && isBoardLinkPost(message.content ?? "")) {
      return { fingerprint: "", postedAt: message.timestamp };
    }
  }
  return null;
}

export async function recoverSummaryPostState(): Promise<SummaryPostState | null> {
  if (recovered) {
    return memory;
  }
  recovered = true;

  const stored = await readStoredState();
  let channelReadable = false;
  let channelSummary: { fingerprint: string; postedAt: string } | null = null;

  if (config.discordBotToken) {
    try {
      channelSummary = await readLatestChannelSummary();
      channelReadable = true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "channel read failed";
      log.warn("roadmap_summary_channel_recovery_failed", { reason });
    }
  }

  const storedTime = stored?.postedAt ? Date.parse(stored.postedAt) : Number.NaN;
  const channelTime = channelSummary ? Date.parse(channelSummary.postedAt) : Number.NaN;
  const useChannel =
    channelSummary && (!stored?.fingerprint || !Number.isFinite(storedTime) || channelTime >= storedTime);

  if (useChannel && channelSummary) {
    memory = {
      fingerprint: channelSummary.fingerprint,
      postedAt: channelSummary.postedAt,
      lastAutoPostAt: stored?.lastAutoPostAt ?? null,
      channelReadable,
    };
  } else if (stored?.fingerprint && stored.postedAt) {
    memory = {
      fingerprint: stored.fingerprint,
      postedAt: stored.postedAt,
      lastAutoPostAt: stored.lastAutoPostAt ?? null,
      channelReadable,
    };
  } else {
    memory = channelReadable
      ? { fingerprint: "", postedAt: "", lastAutoPostAt: null, channelReadable }
      : null;
  }

  log.info("roadmap_summary_state_recovered", {
    hasFingerprint: Boolean(memory?.fingerprint),
    channelReadable,
  });
  return memory;
}

export function getSummaryPostState(): SummaryPostState | null {
  return memory;
}

export async function rememberSummaryPost(input: {
  fingerprint: string;
  postedAt: string;
  autoPost: boolean;
}): Promise<void> {
  const previous = memory;
  memory = {
    fingerprint: input.fingerprint,
    postedAt: input.postedAt,
    lastAutoPostAt: input.autoPost ? input.postedAt : previous?.lastAutoPostAt ?? null,
    channelReadable: previous?.channelReadable ?? false,
  };
  await writeStoredState(memory);
}
