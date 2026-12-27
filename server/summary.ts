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
  startsList?: boolean;
};

const FENCE = "```";
const TRUNCATION_MARK = "\n…";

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
    .replace(/^[ \t]*`{3,}[^\n]*$/gm, "")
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

function truncateDescription(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  let cut = text.slice(0, max - TRUNCATION_MARK.length);
  if (/[\uD800-\uDBFF]$/.test(cut)) {
    cut = cut.slice(0, -1);
  }
  const lineBreak = cut.lastIndexOf("\n");
  const space = cut.lastIndexOf(" ");
  if (lineBreak > 0 && lineBreak >= cut.length - 200) {
    cut = cut.slice(0, lineBreak);
  } else if (space > 0 && space >= cut.length - 40) {
    cut = cut.slice(0, space);
  }
  return `${cut.trimEnd()}${TRUNCATION_MARK}`;
}

function cardText(card: RoadmapCard, budget: number, titleSuffix = ""): string {
  const title = card.name.trim() || "Untitled card";
  const labels = labelText(card);
  const titleLine = `• **${title}**${titleSuffix}`;
  const head = labels ? `${titleLine}\n${labels}` : titleLine;
  const description = readableDescription(card.desc);
  const room = budget - head.length - `\n${FENCE}\n\n${FENCE}`.length;
  if (!description || room <= TRUNCATION_MARK.length) {
    return head;
  }
  return `${head}\n${FENCE}\n${truncateDescription(description, room)}\n${FENCE}`;
}

function isWelcomeCard(card: RoadmapCard): boolean {
  return /welcome to project icarus/i.test(card.name);
}

function boardLines(payload: RoadmapPayload, limit = DISCORD_MESSAGE_LIMIT): SummaryLine[] {
  const welcome = payload.lists.flatMap((list) => list.cards).find(isWelcomeCard);
  let title = `${heading(payload.board.name)}\n\n`;
  // Discord stops parsing a masked link when unmatched "[" characters follow it,
  // and every ANSI label color code opens with one. The bold wrapper makes
  // Discord parse the link on its own, apart from the rest of the message.
  const link = `**[Roadmap](${TRELLO_BOARD_SHORT_URL})**`;
  if (payload.stale) {
    title += "*Trello could not be refreshed. Showing the last cached roadmap.*\n";
  }

  const header = welcome
    ? `${title}${cardText(welcome, limit - title.length, ` - ${link}`)}`
    : `${title}${link}`;
  const lines: SummaryLine[] = [{ text: header }];

  for (const list of payload.lists) {
    const listHeading = heading(list.name);
    const cards = list.cards.filter((card) => card !== welcome);
    const budget = limit - continuationHeading(listHeading).length - 1;
    const entries =
      cards.length === 0 ? ["*No cards*"] : cards.map((card) => cardText(card, budget));

    entries.forEach((entry, index) => {
      lines.push(
        index === 0
          ? { text: `${listHeading}\n${entry}`, listHeading, startsList: true }
          : { text: entry, listHeading },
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

export function packDiscordMessages(lines: SummaryLine[], limit = DISCORD_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let current = "";

  for (const line of lines) {
    for (const piece of splitOversized(line.text, limit)) {
      if (!current) {
        current = piece;
        continue;
      }
      const candidate = `${current}${line.startsList ? "\n\n" : "\n"}${piece}`;
      if (candidate.length <= limit) {
        current = candidate;
        continue;
      }
      chunks.push(current);
      const continued =
        line.listHeading && !line.startsList
          ? `${continuationHeading(line.listHeading)}\n${piece}`
          : piece;
      current = continued.length <= limit ? continued : piece;
    }
  }

  if (current) {
    chunks.push(current);
  }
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
