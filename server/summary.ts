import { createHash } from "node:crypto";
import { TRELLO_BOARD_SHORT_URL } from "./config.js";
import type { RoadmapCard, RoadmapPayload } from "./types.js";

export const DISCORD_MESSAGE_LIMIT = 2000;
const SUMMARY_COMPONENT_PREFIX = "roadmap-summary:";

export type RoadmapSummarySource =
  | { kind: "board"; payload: RoadmapPayload }
  | { kind: "unavailable" };

type SummaryCard = {
  title: string;
  head: string;
  description: string;
};

type SummaryLine = {
  text: string;
  listHeading?: string;
  startsList?: boolean;
  card?: SummaryCard;
};

const FENCE = "```";
const BOX_OVERHEAD = `\n${FENCE}\n\n${FENCE}`.length;
// An oversized card starts in the space left in the current message only when
// that space can hold a useful part of its description.
const MIN_DESCRIPTION_START = 400;

const ANSI_ESCAPE = "\u001b";
const ANSI_RESET = `${ANSI_ESCAPE}[0m`;

// Discord only colors message text inside an ansi code block. These are the
// basic ANSI foreground colors that every desktop renderer draws.
const ANSI_LABEL_COLORS = new Map<string, number>([
  ["red", 31],
  ["green", 32],
  ["lime", 32],
  ["yellow", 33],
  ["orange", 33],
  ["blue", 34],
  ["purple", 35],
  ["pink", 35],
  ["sky", 36],
]);

function ansiLabelColor(color: string | null): number | undefined {
  const base = (color ?? "").trim().toLowerCase().replace(/_(?:light|dark)$/, "");
  return ANSI_LABEL_COLORS.get(base);
}

function codeBlockLabel(name: string): string {
  return name
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/`+/g, "'");
}

function labelText(card: RoadmapCard): string {
  const labels = card.labels
    .map((label) => ({ name: label.name.trim(), color: ansiLabelColor(label.color) }))
    .filter((label) => label.name);
  if (labels.length === 0) {
    return "";
  }
  if (labels.every((label) => label.color === undefined)) {
    return `*${labels.map((label) => label.name).join(", ")}*`;
  }
  const line = labels
    .map(({ name, color }) => {
      const text = codeBlockLabel(name);
      return color === undefined ? text : `${ANSI_ESCAPE}[1;${color}m${text}${ANSI_RESET}`;
    })
    .join(", ");
  return `${FENCE}ansi\n${line}\n${FENCE}`;
}

function heading(text: string): string {
  return `***${text}***`;
}

function continuationHeading(listHeading: string): string {
  return `${listHeading} (continued)`;
}

// Discord shows code blocks literally, so Trello's markdown markers are removed.
function readableDescription(raw: string | undefined): string {
  const text = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\uFEFF]/g, "")
    .replace(/^[ \t]*`{3,}[\w+.-]*[ \t]*$/gm, "")
    .replace(/!?\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) =>
      !label || label === url ? url : `${label} (${url})`,
    )
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]{0,3}>[ \t]?/gm, "")
    .replace(/(?<!\\)\*\*([^\n]+?)(?<!\\)\*\*/g, "$1")
    .replace(/(^|[^\w\\])__([^\n]+?)(?<!\\)__(?!\w)/g, "$1$2")
    .replace(/(?<!\\)~~([^\n]+?)(?<!\\)~~/g, "$1")
    .replace(/(^|[^\w*\\])\*([^\s*](?:[^*\n]*?[^\s*\\])?)\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w\\])_([^\s_](?:[^_\n]*?[^\s_\\])?)_(?!\w)/g, "$1$2")
    .replace(/(?<![\\`])`([^`\n\\]+)`(?!`)/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .replace(/`+/g, "'")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n");

  return text.trim();
}

function descriptionBox(text: string): string {
  return `\n${FENCE}\n${text}\n${FENCE}`;
}

// Splits off at most max characters, preferring a paragraph break, then a line
// break, then a space. Only the whitespace at the split point is consumed.
function splitDescription(text: string, max: number): [string, string] {
  const preferred = Math.max(1, Math.floor(max / 2));
  const paragraph = text.lastIndexOf("\n\n", max);
  const line = text.lastIndexOf("\n", max);
  const space = text.lastIndexOf(" ", max);

  let cut = -1;
  if (paragraph >= Math.max(1, Math.floor(max * 0.7))) {
    cut = paragraph;
  } else if (line >= preferred) {
    cut = line;
  } else if (space > 0 && space >= max - 200) {
    cut = space;
  } else if (line > 0) {
    cut = line;
  } else if (space > 0) {
    cut = space;
  }

  const part = cut > 0 ? text.slice(0, cut).trimEnd() : "";
  if (!part) {
    cut = max;
    if (cut > 1 && /[\uD800-\uDBFF]/.test(text.charAt(cut - 1))) {
      cut -= 1;
    }
    return [text.slice(0, cut), text.slice(cut)];
  }
  let next = cut;
  const separator = text.charAt(cut);
  while (text.charAt(next) === separator) {
    next += 1;
  }
  while (text.charAt(next) === "\n") {
    next += 1;
  }
  return [part, text.slice(next)];
}

function summaryCard(card: RoadmapCard, titleSuffix = ""): SummaryCard {
  const title = card.name.trim() || "Untitled card";
  const labels = labelText(card);
  const titleLine = `• **${title}**${titleSuffix}`;
  const head = labels ? `${titleLine}\n${labels}` : titleLine;
  return { title, head, description: readableDescription(card.desc) };
}

function cardText(card: SummaryCard): string {
  return card.description ? `${card.head}${descriptionBox(card.description)}` : card.head;
}

function isWelcomeCard(card: RoadmapCard): boolean {
  return /welcome to project icarus/i.test(card.name);
}

function boardLines(payload: RoadmapPayload): SummaryLine[] {
  const welcome = payload.lists.flatMap((list) => list.cards).find(isWelcomeCard);
  let title = `${heading(payload.board.name)}\n\n`;
  // Discord stops parsing a masked link when unmatched "[" characters follow it,
  // and every ANSI label color code opens with one. The bold wrapper makes
  // Discord parse the link on its own, apart from the rest of the message.
  const link = `**[Roadmap](${TRELLO_BOARD_SHORT_URL})**`;
  if (payload.stale) {
    title += "*Trello could not be refreshed. Showing the last cached roadmap.*\n";
  }

  const lines: SummaryLine[] = [];
  if (welcome) {
    const card = summaryCard(welcome, ` - ${link}`);
    lines.push({ text: `${title}${cardText(card)}`, card });
  } else {
    lines.push({ text: `${title}${link}` });
  }

  for (const list of payload.lists) {
    const listHeading = heading(list.name);
    const cards = list.cards.filter((card) => card !== welcome);
    if (cards.length === 0) {
      lines.push({ text: `${listHeading}\n*No cards*`, listHeading, startsList: true });
      continue;
    }

    cards.forEach((entry, index) => {
      const card = summaryCard(entry);
      lines.push(
        index === 0
          ? { text: `${listHeading}\n${cardText(card)}`, listHeading, startsList: true, card }
          : { text: cardText(card), listHeading, card },
      );
    });
  }

  return lines;
}

function splitOversized(text: string, limit: number): string[] {
  if (text.length <= limit) {
    return [text];
  }
  return Array.from({ length: Math.ceil(text.length / limit) }, (_, index) =>
    text.slice(index * limit, index * limit + limit),
  );
}

function cardContinuation(card: SummaryCard, listHeading: string | undefined, limit: number): string {
  const cardHeading = `• **${card.title}** (continued)`;
  const withList = listHeading ? `${continuationHeading(listHeading)}\n${cardHeading}` : cardHeading;
  const roomFor = (prefix: string) => limit - prefix.length - BOX_OVERHEAD;
  if (roomFor(withList) >= MIN_DESCRIPTION_START) {
    return withList;
  }
  if (roomFor(cardHeading) >= MIN_DESCRIPTION_START) {
    return cardHeading;
  }
  return listHeading && roomFor(continuationHeading(listHeading)) >= MIN_DESCRIPTION_START
    ? continuationHeading(listHeading)
    : "(continued)";
}

export function packDiscordMessages(lines: SummaryLine[], limit = DISCORD_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    if (current) {
      chunks.push(current);
      current = "";
    }
  };

  for (const line of lines) {
    const separator = current ? (line.startsList ? "\n\n" : "\n") : "";
    const candidate = `${current}${separator}${line.text}`;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }

    const freshPrefix =
      line.listHeading && !line.startsList ? `${continuationHeading(line.listHeading)}\n` : "";
    const fresh = `${freshPrefix}${line.text}`;
    if (fresh.length <= limit) {
      flush();
      current = fresh;
      continue;
    }

    const card = line.card;
    if (!card?.description) {
      for (const piece of splitOversized(line.text, limit)) {
        if (!current) {
          current = piece;
          continue;
        }
        const joined = `${current}${line.startsList ? "\n\n" : "\n"}${piece}`;
        if (joined.length <= limit) {
          current = joined;
          continue;
        }
        chunks.push(current);
        const continued = `${freshPrefix}${piece}`;
        current = continued.length <= limit ? continued : piece;
      }
      continue;
    }

    // The card is longer than one message, so its description continues in
    // the following messages, each with its own closed box.
    const lead = line.text.slice(0, line.text.length - descriptionBox(card.description).length);
    const roomFor = (prefix: string) => limit - prefix.length - BOX_OVERHEAD;
    let prefix = `${current}${separator}${lead}`;
    if (current && roomFor(prefix) < MIN_DESCRIPTION_START) {
      flush();
      prefix = `${freshPrefix}${lead}`;
    }
    if (roomFor(prefix) < 1 && freshPrefix && prefix === `${freshPrefix}${lead}`) {
      prefix = lead;
    }

    let remaining = card.description;
    const continuation = cardContinuation(card, line.listHeading, limit);
    if (roomFor(prefix) < 1) {
      chunks.push(...splitOversized(prefix, limit));
      prefix = continuation;
    }

    while (remaining.length > roomFor(prefix)) {
      const [part, rest] = splitDescription(remaining, roomFor(prefix));
      chunks.push(`${prefix}${descriptionBox(part)}`);
      remaining = rest;
      prefix = continuation;
    }
    current = remaining ? `${prefix}${descriptionBox(remaining)}` : "";
  }

  flush();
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
  if (/^\*\*\*[^\n]+\*\*\*\n(?:• \*\*|\*No cards\*)/.test(visible)) {
    return true;
  }
  if (/^• \*\*[^\n]+\*\* \(continued\)\n```\n/.test(visible)) {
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
