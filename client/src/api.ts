import type { AppConfig, RoadmapPayload } from "./types";

export function isDiscordActivity(): boolean {
  const params = new URLSearchParams(window.location.search);
  return (
    params.has("frame_id") ||
    params.has("instance_id") ||
    window.location.hostname.endsWith("discordsays.com")
  );
}

export async function fetchConfig(): Promise<AppConfig> {
  const response = await fetch("/api/config");
  if (!response.ok) {
    throw new Error("Unable to load app configuration");
  }
  return (await response.json()) as AppConfig;
}

export async function fetchRoadmap(refresh = false): Promise<RoadmapPayload> {
  const url = refresh ? "/api/roadmap?refresh=1" : "/api/roadmap";
  const response = await fetch(url);
  const payload = (await response.json()) as RoadmapPayload & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || "Unable to load the roadmap");
  }
  return payload;
}

export async function exchangeCode(code: string): Promise<string> {
  const response = await fetch("/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const payload = (await response.json()) as { access_token?: string; error?: string };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error || "Discord authentication failed");
  }
  return payload.access_token;
}
