import { getRoadmap } from "./cache.js";
import { config } from "./config.js";
import { log } from "./log.js";
import {
  buildRoadmapSummaryPosts,
  roadmapFingerprint,
  roadmapPostCompareText,
  summaryPostText,
  type RoadmapSummaryPost,
} from "./summary.js";
import type { RoadmapPayload } from "./types.js";
import {
  deleteStaleRoadmapControls,
  getSummaryPostState,
  recoverSummaryPostState,
  rememberSummaryPost,
} from "./summary-state.js";

const DISCORD_API = "https://discord.com/api/v10";
export const SUMMARY_AUTO_POST_COOLDOWN_MS = 5 * 60_000;

let queue: Promise<void> = Promise.resolve();
let timer: NodeJS.Timeout | null = null;

function withSummaryLock<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const MAX_RATE_LIMIT_RETRIES = 5;
const MAX_RATE_LIMIT_WAIT_MS = 30_000;

async function postChannelMessage(channelId: string, post: RoadmapSummaryPost): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timerHandle = setTimeout(() => controller.abort(), config.discordTimeoutMs);
    let waitMs: number;
    try {
      const response = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${config.discordBotToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          flags: post.flags,
          components: post.components,
          allowed_mentions: { parse: [] },
        }),
        signal: controller.signal,
      });
      if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        const limited = (await response.json().catch(() => ({}))) as { retry_after?: number };
        const seconds = Number(limited.retry_after ?? response.headers.get("retry-after") ?? 1);
        waitMs = Math.max(250, (Number.isFinite(seconds) ? seconds : 1) * 1000);
        if (waitMs > MAX_RATE_LIMIT_WAIT_MS) {
          throw new Error(`Discord channel post failed: HTTP ${response.status}`);
        }
      } else if (!response.ok) {
        throw new Error(`Discord channel post failed: HTTP ${response.status}`);
      } else {
        const payload = (await response.json()) as { timestamp?: string };
        return payload.timestamp ?? new Date().toISOString();
      }
    } finally {
      clearTimeout(timerHandle);
    }
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

function currentSummary(payload: RoadmapPayload): {
  posts: RoadmapSummaryPost[];
  postedText: string;
  fingerprint: string;
} {
  const posts = buildRoadmapSummaryPosts({ kind: "board", payload });
  return {
    posts,
    postedText: summaryPostText(posts.map((post) => roadmapPostCompareText(post))),
    fingerprint: roadmapFingerprint(payload),
  };
}

async function lastPostStillCurrent(payload: RoadmapPayload): Promise<boolean> {
  const state = getSummaryPostState();
  if (!state?.postedText) {
    return false;
  }
  return state.postedText === currentSummary(payload).postedText;
}

export async function postRoadmapSummary(channelId: string, autoPost: boolean): Promise<string> {
  return withSummaryLock(async () => {
    await recoverSummaryPostState();
    const payload = await getRoadmap();
    const summary = currentSummary(payload);
    if (await lastPostStillCurrent(payload)) {
      await deleteStaleRoadmapControls();
      return getSummaryPostState()?.postedAt ?? "";
    }
    const state = getSummaryPostState();
    if (autoPost) {
      const lastAuto = state?.lastAutoPostAt ? Date.parse(state.lastAutoPostAt) : Number.NaN;
      if (Number.isFinite(lastAuto) && Date.now() - lastAuto < SUMMARY_AUTO_POST_COOLDOWN_MS) {
        return state?.postedAt ?? "";
      }
    }

    let postedAt = new Date().toISOString();
    for (const post of summary.posts) {
      postedAt = await postChannelMessage(channelId, post);
    }
    await rememberSummaryPost({
      fingerprint: summary.fingerprint,
      postedText: summary.postedText,
      postedAt,
      autoPost,
    });
    await deleteStaleRoadmapControls();
    log.info("roadmap_summary_posted", { autoPost, channelId, fingerprint: summary.fingerprint });
    return postedAt;
  });
}

export async function evaluateManualSummary(): Promise<
  | { action: "unchanged"; postedAt: string }
  | { action: "post" }
  | { action: "unavailable" }
> {
  return withSummaryLock(async () => {
    await recoverSummaryPostState();
    try {
      const payload = await getRoadmap();
      if (await lastPostStillCurrent(payload)) {
        await deleteStaleRoadmapControls();
        return { action: "unchanged", postedAt: getSummaryPostState()?.postedAt ?? "" };
      }
      return { action: "post" };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Roadmap unavailable";
      log.warn("roadmap_summary_unavailable", { reason });
      return { action: "unavailable" };
    }
  });
}

async function pollSummary(): Promise<void> {
  if (!config.discordBotToken) {
    return;
  }

  await recoverSummaryPostState();
  const state = getSummaryPostState();
  if (!state?.channelReadable && !state?.postedText) {
    log.warn("roadmap_summary_auto_post_skipped", {
      reason: "last summary could not be recovered, so a restart will not post again",
    });
    return;
  }

  let payload: RoadmapPayload;
  try {
    payload = await getRoadmap();
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Roadmap unavailable";
    log.warn("roadmap_summary_poll_failed", { reason });
    return;
  }

  if (await lastPostStillCurrent(payload)) {
    await deleteStaleRoadmapControls();
    return;
  }

  const lastAuto = state.lastAutoPostAt ? Date.parse(state.lastAutoPostAt) : Number.NaN;
  if (Number.isFinite(lastAuto) && Date.now() - lastAuto < SUMMARY_AUTO_POST_COOLDOWN_MS) {
    log.info("roadmap_summary_auto_post_deferred", { reason: "cooldown" });
    return;
  }

  await postRoadmapSummary(config.discordChannelId, true);
}

export function startSummaryWatch(): void {
  if (!config.discordBotToken) {
    log.info("roadmap_summary_watch_skipped", { reason: "DISCORD_BOT_TOKEN is not set" });
    return;
  }
  if (timer) {
    return;
  }

  void pollSummary().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : "summary poll failed";
    log.error("roadmap_summary_poll_failed", { reason });
  });

  timer = setInterval(() => {
    void pollSummary().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : "summary poll failed";
      log.error("roadmap_summary_poll_failed", { reason });
    });
  }, config.cacheTtlMs);
  timer.unref();
}
