import { createHash } from "node:crypto";
import type { RoadmapPayload } from "./types.js";

const SUMMARY_COMPONENT_PREFIX = "roadmap-summary:";
const FINGERPRINT_PATTERN = /^[a-f0-9]{16}$/;

export function roadmapChannelPost(payload: RoadmapPayload): string {
  return payload.board.url;
}

export function roadmapFingerprint(payload: RoadmapPayload): string {
  const canonical = {
    boardName: payload.board.name,
    boardUrl: payload.board.url,
    lists: payload.lists.map((list) => ({
      name: list.name,
      cards: list.cards.map((card) => ({
        name: card.name,
        labels: card.labels.map((label) => label.name),
      })),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 16);
}

export function readSummaryComponentId(customId: string | undefined): string | null {
  if (!customId?.startsWith(SUMMARY_COMPONENT_PREFIX)) {
    return null;
  }
  const fingerprint = customId.slice(SUMMARY_COMPONENT_PREFIX.length);
  return FINGERPRINT_PATTERN.test(fingerprint) ? fingerprint : null;
}

export function readLegacySummaryId(content: string): string | null {
  const match = content.match(/(?:^|\n)Summary id: ([a-f0-9]{16})\s*$/);
  return match?.[1] ?? null;
}

export function isBoardLinkPost(content: string): boolean {
  const visible = content.trim();
  return visible === "https://trello.com/b/jzckf5pd" || visible.startsWith("https://trello.com/b/jzckf5pd/");
}
