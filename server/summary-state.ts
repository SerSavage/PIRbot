import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { log } from "./log.js";
import {
  flattenDiscordComponents,
  isLegacyRoadmapControl,
  isRoadmapChannelPost,
  summaryPostText,
} from "./summary.js";

const DISCORD_API = "https://discord.com/api/v10";
const SUMMARY_GROUP_WINDOW_MS = 2 * 60_000;

export type SummaryPostState = {
  fingerprint: string;
  postedText: string;
  postedAt: string;
  lastAutoPostAt: string | null;
  channelReadable: boolean;
  staleMessageIds: string[];
};

type StoredState = {
  fingerprint?: string;
  postedText?: string;
  postedAt?: string;
  lastAutoPostAt?: string | null;
};

type DiscordMessage = {
  id?: string;
  content?: string;
  timestamp?: string;
  author?: { id?: string; bot?: boolean };
  components?: unknown[];
};

function messageText(message: DiscordMessage): string {
  const componentText = flattenDiscordComponents(message.components);
  return componentText || (message.content ?? "");
}

type ChannelSummary = {
  postedText: string;
  postedAt: string;
  staleMessageIds: string[];
};

let memory: SummaryPostState | null = null;
let recovered = false;

function statePath(): string {
  return path.resolve(process.cwd(), "var/roadmap-summary-state.json");
}

function messageHasLegacyControl(message: DiscordMessage): boolean {
  const walk = (component: unknown): boolean => {
    if (!component || typeof component !== "object") {
      return false;
    }
    const item = component as { custom_id?: string; components?: unknown[] };
    if (isLegacyRoadmapControl(item.custom_id)) {
      return true;
    }
    return (item.components ?? []).some(walk);
  };
  return (message.components ?? []).some(walk);
}

function isRoadmapBotMessage(message: DiscordMessage): boolean {
  return isRoadmapChannelPost(messageText(message)) || messageHasLegacyControl(message);
}

async function discordRequest(pathname: string, method = "GET"): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.discordTimeoutMs);
  try {
    const response = await fetch(`${DISCORD_API}${pathname}`, {
      method,
      headers: { Authorization: `Bot ${config.discordBotToken}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Discord API ${method} ${pathname} failed: HTTP ${response.status}`);
    }
    if (response.status === 204) {
      return null;
    }
    const text = await response.text();
    return text ? (JSON.parse(text) as unknown) : null;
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
        postedText: state.postedText,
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

async function readLatestChannelSummary(): Promise<ChannelSummary | null> {
  const me = (await discordRequest("/users/@me")) as { id?: string };
  const botId = me.id;
  if (!botId) {
    throw new Error("Discord bot identity was unavailable");
  }

  const messages = (await discordRequest(
    `/channels/${config.discordChannelId}/messages?limit=100`,
  )) as DiscordMessage[];

  const botMessages = (messages ?? []).filter((message) => message.author?.id === botId);
  const staleMessageIds = botMessages
    .filter((message) => message.id && messageHasLegacyControl(message))
    .map((message) => message.id as string);

  const newestIndex = botMessages.findIndex((message) => isRoadmapBotMessage(message));
  if (newestIndex < 0) {
    return staleMessageIds.length > 0
      ? { postedText: "", postedAt: "", staleMessageIds }
      : null;
  }

  const newest = botMessages[newestIndex];
  const newestTime = Date.parse(newest?.timestamp ?? "");
  const group: DiscordMessage[] = [];
  for (let index = newestIndex; index < botMessages.length; index += 1) {
    const message = botMessages[index];
    if (!message || !isRoadmapBotMessage(message)) {
      break;
    }
    const messageTime = Date.parse(message.timestamp ?? "");
    if (
      group.length > 0 &&
      Number.isFinite(newestTime) &&
      Number.isFinite(messageTime) &&
      newestTime - messageTime > SUMMARY_GROUP_WINDOW_MS
    ) {
      break;
    }
    group.push(message);
  }

  const chronological = [...group].reverse();
  const postedAt = chronological[chronological.length - 1]?.timestamp ?? newest?.timestamp ?? "";
  return {
    postedText: summaryPostText(chronological.map((message) => messageText(message))),
    postedAt,
    staleMessageIds,
  };
}

export async function recoverSummaryPostState(): Promise<SummaryPostState | null> {
  if (recovered) {
    return memory;
  }
  recovered = true;

  const stored = await readStoredState();
  let channelReadable = false;
  let channelSummary: ChannelSummary | null = null;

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
  const channelTime = channelSummary?.postedAt ? Date.parse(channelSummary.postedAt) : Number.NaN;
  const useChannel =
    Boolean(channelSummary?.postedAt) &&
    (!stored?.postedText || !Number.isFinite(storedTime) || channelTime >= storedTime);

  if (useChannel && channelSummary) {
    memory = {
      fingerprint: stored?.fingerprint ?? "",
      postedText: channelSummary.postedText,
      postedAt: channelSummary.postedAt,
      lastAutoPostAt: stored?.lastAutoPostAt ?? null,
      channelReadable,
      staleMessageIds: channelSummary.staleMessageIds,
    };
  } else if (stored?.postedText && stored.postedAt) {
    memory = {
      fingerprint: stored.fingerprint ?? "",
      postedText: stored.postedText,
      postedAt: stored.postedAt,
      lastAutoPostAt: stored.lastAutoPostAt ?? null,
      channelReadable,
      staleMessageIds: channelSummary?.staleMessageIds ?? [],
    };
  } else {
    memory = channelReadable
      ? {
          fingerprint: "",
          postedText: "",
          postedAt: "",
          lastAutoPostAt: null,
          channelReadable,
          staleMessageIds: channelSummary?.staleMessageIds ?? [],
        }
      : null;
  }

  log.info("roadmap_summary_state_recovered", {
    hasPostedText: Boolean(memory?.postedText),
    channelReadable,
  });
  return memory;
}

export function getSummaryPostState(): SummaryPostState | null {
  return memory;
}

export async function rememberSummaryPost(input: {
  fingerprint: string;
  postedText: string;
  postedAt: string;
  autoPost: boolean;
}): Promise<void> {
  const previous = memory;
  memory = {
    fingerprint: input.fingerprint,
    postedText: input.postedText,
    postedAt: input.postedAt,
    lastAutoPostAt: input.autoPost ? input.postedAt : previous?.lastAutoPostAt ?? null,
    channelReadable: previous?.channelReadable ?? false,
    staleMessageIds: [],
  };
  await writeStoredState(memory);
}

export async function deleteStaleRoadmapControls(): Promise<void> {
  const ids = memory?.staleMessageIds ?? [];
  if (!config.discordBotToken || ids.length === 0) {
    return;
  }

  for (const id of ids) {
    try {
      await discordRequest(`/channels/${config.discordChannelId}/messages/${id}`, "DELETE");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "message delete failed";
      log.warn("roadmap_summary_stale_control_delete_failed", { reason });
    }
  }

  if (memory) {
    memory = { ...memory, staleMessageIds: [] };
  }
}
