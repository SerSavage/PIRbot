import { createHash } from "node:crypto";
import { TRELLO_BOARD_SHORT_URL } from "./config.js";
import type { RoadmapCard, RoadmapPayload } from "./types.js";

export const DISCORD_MESSAGE_LIMIT = 2000;
const SUMMARY_COMPONENT_PREFIX = "roadmap-summary:";

export type RoadmapSummarySource =
  | { kind: "board"; payload: RoadmapPayload }
  | { kind: "unavailable" };

type SummaryLine = {
  text: string;
  listHeading?: string;
};

function labelText(card: RoadmapCard): string {
  return card.labels
    .map((label) => label.name.trim())
    .filter(Boolean)
    .join(", ");
}

function heading(text: string): string {
  return `***${text}***`;
}

function cardText(card: RoadmapCard): string {
  const title = card.name.trim() || "Untitled card";
  const labels = labelText(card);
  return labels ? `• **${title}**\n*${labels}*` : `• **${title}**`;
}

function isWelcomeCard(card: RoadmapCard): boolean {
  return /welcome to project icarus/i.test(card.name);
}

function boardLines(payload: RoadmapPayload): SummaryLine[] {
  const welcome = payload.lists.flatMap((list) => list.cards).find(isWelcomeCard);
  const lines: SummaryLine[] = [{ text: heading(payload.board.name) }, { text: "" }];

  if (welcome) {
    lines.push({ text: cardText(welcome) });
  }
  lines.push({ text: payload.board.url });

  if (payload.stale) {
    lines.push({ text: "" });
    lines.push({ text: "*Trello could not be refreshed. Showing the last cached roadmap.*" });
  }

  for (const list of payload.lists) {
    const listHeading = heading(list.name);
    const cards = list.cards.filter((card) => card !== welcome);
    lines.push({ text: "" });
    lines.push({ text: listHeading });

    if (cards.length === 0) {
      lines.push({ text: "*No cards*", listHeading });
      continue;
    }

    for (const card of cards) {
      lines.push({ text: cardText(card), listHeading });
    }
  }

  return lines;
}

function pushChunk(chunks: string[], current: string): string {
  if (current) {
    chunks.push(current);
  }
  return "";
}

export function packDiscordMessages(lines: SummaryLine[], limit = DISCORD_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let current = "";

  const startContinuation = (line: SummaryLine): string => {
    const prefix = line.listHeading ? `${line.listHeading} (continued)` : "";
    if (!prefix || line.text === line.listHeading) {
      return line.text;
    }
    const combined = `${prefix}\n${line.text}`;
    return combined.length <= limit ? combined : line.text;
  };

  for (const line of lines) {
    const pieces =
      line.text.length <= limit
        ? [line.text]
        : Array.from({ length: Math.ceil(line.text.length / limit) }, (_, index) =>
            line.text.slice(index * limit, index * limit + limit),
          );

    for (const piece of pieces) {
      const candidate = current ? `${current}\n${piece}` : piece;
      if (candidate.length <= limit) {
        current = candidate;
        continue;
      }
      current = pushChunk(chunks, current);
      current = startContinuation({ ...line, text: piece });
    }
  }

  pushChunk(chunks, current);
  return chunks.length > 0
    ? chunks
    : ["The Trello roadmap is unavailable right now. No cached board is available."];
}

export function buildRoadmapSummaryMessages(source: RoadmapSummarySource): string[] {
  if (source.kind === "unavailable") {
    return ["The Trello roadmap is unavailable right now. No cached board is available."];
  }
  return packDiscordMessages(boardLines(source.payload));
}

export function summaryPostText(messages: string[]): string {
  return messages
    .map((message) => message.replace(/(?:\n+)?Summary id: [a-f0-9]{16}\s*$/u, "").trim())
    .filter(Boolean)
    .join("\n\n");
}

export function roadmapFingerprint(payload: RoadmapPayload): string {
  return createHash("sha256")
    .update(summaryPostText(buildRoadmapSummaryMessages({ kind: "board", payload })))
    .digest("hex")
    .slice(0, 16);
}

export function isRoadmapChannelPost(content: string): boolean {
  const visible = content.trim();
  if (!visible) {
    return false;
  }
  if (visible.includes(TRELLO_BOARD_SHORT_URL)) {
    return true;
  }
  if (/Summary id: [a-f0-9]{16}\s*$/u.test(visible)) {
    return true;
  }
  return visible.includes("(continued)");
}

export function isLegacyRoadmapControl(customId: string | undefined): boolean {
  return Boolean(customId?.startsWith(SUMMARY_COMPONENT_PREFIX));
}

export function summaryContainsEveryCard(payload: RoadmapPayload, messages: string[]): boolean {
  const text = messages.join("\n");
  return payload.lists.every(
    (list) => text.includes(list.name) && list.cards.every((card) => text.includes(card.name)),
  );
}
