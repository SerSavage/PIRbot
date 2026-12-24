import { config } from "./config.js";
import { log } from "./log.js";
import { fetchRoadmapFromTrello } from "./trello.js";
import type { RoadmapPayload } from "./types.js";

type CacheState = {
  payload: Omit<RoadmapPayload, "fetchedAt" | "stale" | "source"> | null;
  fetchedAt: number | null;
  inflight: Promise<void> | null;
};

const state: CacheState = {
  payload: null,
  fetchedAt: null,
  inflight: null,
};

function isFresh(): boolean {
  return Boolean(state.payload && state.fetchedAt && Date.now() - state.fetchedAt < config.cacheTtlMs);
}

async function refresh(): Promise<void> {
  const live = await fetchRoadmapFromTrello();
  state.payload = live;
  state.fetchedAt = Date.now();
}

export async function getRoadmap(options?: { force?: boolean }): Promise<RoadmapPayload> {
  const force = Boolean(options?.force);

  if (!force && isFresh() && state.payload && state.fetchedAt) {
    return {
      ...state.payload,
      fetchedAt: new Date(state.fetchedAt).toISOString(),
      stale: false,
      source: "cache",
    };
  }

  if (!state.inflight) {
    state.inflight = refresh().finally(() => {
      state.inflight = null;
    });
  }

  try {
    await state.inflight;
  } catch (error) {
    if (state.payload && state.fetchedAt) {
      log.warn("roadmap_serving_stale_cache", {
        fetchedAt: new Date(state.fetchedAt).toISOString(),
      });
      return {
        ...state.payload,
        fetchedAt: new Date(state.fetchedAt).toISOString(),
        stale: true,
        source: "cache",
      };
    }
    throw error;
  }

  if (!state.payload || !state.fetchedAt) {
    throw new Error("Roadmap cache is empty after refresh");
  }

  return {
    ...state.payload,
    fetchedAt: new Date(state.fetchedAt).toISOString(),
    stale: false,
    source: "live",
  };
}

export function getLastUpdated(): {
  fetchedAt: string | null;
  stale: boolean;
  ageMs: number | null;
  hasCache: boolean;
} {
  if (!state.fetchedAt) {
    return { fetchedAt: null, stale: false, ageMs: null, hasCache: false };
  }
  const ageMs = Date.now() - state.fetchedAt;
  return {
    fetchedAt: new Date(state.fetchedAt).toISOString(),
    stale: ageMs >= config.cacheTtlMs,
    ageMs,
    hasCache: Boolean(state.payload),
  };
}

export function cacheSnapshot(): { hasCache: boolean; fetchedAt: string | null; stale: boolean } {
  const last = getLastUpdated();
  return { hasCache: last.hasCache, fetchedAt: last.fetchedAt, stale: last.stale };
}
