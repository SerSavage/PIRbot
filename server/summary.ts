import type { RoadmapCard, RoadmapPayload } from "./types.js";

export const DISCORD_MESSAGE_LIMIT = 2000;
const CARD_LINE_LIMIT = 180;

export type RoadmapSummarySource =
  | { kind: "board"; payload: RoadmapPayload }
  | { kind: "unavailable" };

function labelText(card: RoadmapCard): string {
  return card.labels
    .map((label) => label.name.trim())
    .filter(Boolean)
    .join(", ");
}

function cardLine(card: RoadmapCard): string {
  const title = card.name.trim() || "Untitled card";
  const labels = labelText(card);
  const withLabels = labels ? `• ${title} — ${labels}` : `• ${title}`;
  if (withLabels.length <= CARD_LINE_LIMIT) {
    return withLabels;
  }
  const titleOnly = `• ${title}`;
  if (titleOnly.length <= DISCORD_MESSAGE_LIMIT) {
    return titleOnly;
  }
  return `${titleOnly.slice(0, DISCORD_MESSAGE_LIMIT - 1)}…`;
}

type SummaryLine = {
  text: string;
  listHeading?: string;
};

function boardLines(payload: RoadmapPayload): SummaryLine[] {
  const lines: SummaryLine[] = [
    { text: `**${payload.board.name}**` },
    { text: payload.board.url },
  ];

  if (payload.stale) {
    lines.push({ text: "Trello could not be refreshed. Showing the last cached roadmap." });
  }

  for (const list of payload.lists) {
    const listHeading = `**${list.name}** (${list.cards.length})`;
    lines.push({ text: "" });
    lines.push({ text: listHeading });
    if (list.cards.length === 0) {
      lines.push({ text: "No cards", listHeading });
      continue;
    }
    for (const card of list.cards) {
      lines.push({ text: cardLine(card), listHeading });
    }
  }

  lines.push({ text: "" });
  lines.push({ text: `Open the Trello board: ${payload.board.url}` });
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
  return chunks.length > 0 ? chunks : ["The Trello roadmap is unavailable right now. No cached board is available."];
}

export function buildRoadmapSummaryMessages(source: RoadmapSummarySource): string[] {
  if (source.kind === "unavailable") {
    return ["The Trello roadmap is unavailable right now. No cached board is available."];
  }
  return packDiscordMessages(boardLines(source.payload));
}

export function summaryContainsEveryCard(payload: RoadmapPayload, messages: string[]): boolean {
  const text = messages.join("\n");
  return payload.lists.every(
    (list) => text.includes(list.name) && list.cards.every((card) => text.includes(card.name)),
  );
}
