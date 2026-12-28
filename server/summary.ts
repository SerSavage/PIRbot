import { createHash } from "node:crypto";
import { summarizeDescription } from "./card-summary.js";
import { TRELLO_BOARD_SHORT_URL } from "./config.js";
import type { RoadmapCard, RoadmapPayload } from "./types.js";

export const DISCORD_MESSAGE_LIMIT = 2000;
export const DISCORD_COMPONENT_TEXT_LIMIT = 4000;
export const DISCORD_COMPONENT_LIMIT = 40;
export const COMPONENTS_V2_FLAG = 1 << 15;

const SUMMARY_COMPONENT_PREFIX = "roadmap-summary:";
const FENCE = "```";
const ANSI_ESCAPE = "\u001b";
const ANSI_RESET = `${ANSI_ESCAPE}[0m`;

const TEXT_DISPLAY = 10;
const MEDIA_GALLERY = 12;
const CONTAINER = 17;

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

const TRELLO_LABEL_COLORS = new Map<string, number>([
  ["green", 0x216e4e],
  ["green_dark", 0x164b35],
  ["green_light", 0x4bce97],
  ["yellow", 0x7f5f01],
  ["yellow_dark", 0x533f04],
  ["yellow_light", 0xc9a227],
  ["orange", 0x9e4c00],
  ["orange_dark", 0x693200],
  ["orange_light", 0xe07b00],
  ["red", 0xae2e24],
  ["red_dark", 0x5d1f1a],
  ["red_light", 0xe2483d],
  ["purple", 0x5e4db2],
  ["purple_dark", 0x352c63],
  ["purple_light", 0x8270db],
  ["blue", 0x0055cc],
  ["blue_dark", 0x09326c],
  ["blue_light", 0x1d7afc],
  ["sky", 0x206a83],
  ["sky_dark", 0x164555],
  ["sky_light", 0x2b88a8],
  ["lime", 0x4c6b1f],
  ["lime_dark", 0x37471f],
  ["lime_light", 0x6a9a23],
  ["pink", 0x943d73],
  ["pink_dark", 0x50253f],
  ["pink_light", 0xcd519d],
  ["black", 0x3d474f],
  ["black_dark", 0x242c33],
  ["black_light", 0x596773],
]);

export type RoadmapSummarySource =
  | { kind: "board"; payload: RoadmapPayload }
  | { kind: "unavailable" };

export type DiscordTextDisplay = {
  type: typeof TEXT_DISPLAY;
  content: string;
};

export type DiscordMediaGallery = {
  type: typeof MEDIA_GALLERY;
  items: Array<{ media: { url: string }; description?: string }>;
};

export type DiscordContainer = {
  type: typeof CONTAINER;
  accent_color?: number;
  components: Array<DiscordTextDisplay | DiscordMediaGallery>;
};

export type DiscordComponent = DiscordTextDisplay | DiscordMediaGallery | DiscordContainer;

export type RoadmapSummaryPost = {
  flags: number;
  components: DiscordComponent[];
  text: string;
};

type CardBlock = {
  components: DiscordComponent[];
  text: string;
  textLength: number;
  componentCount: number;
  listHeading?: string;
  startsList?: boolean;
};

function ansiLabelColor(color: string | null): number | undefined {
  const base = (color ?? "").trim().toLowerCase().replace(/_(?:light|dark)$/, "");
  return ANSI_LABEL_COLORS.get(base);
}

function trelloLabelColor(color: string | null): number | undefined {
  const key = (color ?? "").trim().toLowerCase();
  return TRELLO_LABEL_COLORS.get(key);
}

function codeBlockLabel(name: string): string {
  return name.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/`+/g, "'");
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

function summaryBox(text: string): string {
  return `${FENCE}\n${text}\n${FENCE}`;
}

export function discordCoverUrl(card: RoadmapCard): string | null {
  const imageUrl = card.cover?.imageUrl?.trim() ?? "";
  if (!imageUrl) {
    return null;
  }
  try {
    const parsed = new URL(imageUrl, "https://pirbot.local");
    const src = parsed.searchParams.get("src");
    if (src?.startsWith("https://")) {
      return src;
    }
  } catch {
    // Fall through to a direct https cover URL.
  }
  return imageUrl.startsWith("https://") ? imageUrl : null;
}

function cardAccent(card: RoadmapCard): number | undefined {
  for (const label of card.labels) {
    if (!label.name.trim()) {
      continue;
    }
    const color = trelloLabelColor(label.color);
    if (color !== undefined) {
      return color;
    }
  }
  return undefined;
}

function textDisplay(content: string): DiscordTextDisplay {
  return { type: TEXT_DISPLAY, content };
}

function countComponents(components: DiscordComponent[]): number {
  let count = 0;
  for (const component of components) {
    count += 1;
    if (component.type === CONTAINER) {
      count += component.components.length;
    }
  }
  return count;
}

function textLength(components: DiscordComponent[]): number {
  let length = 0;
  const walk = (component: DiscordComponent) => {
    if (component.type === TEXT_DISPLAY) {
      length += component.content.length;
      return;
    }
    if (component.type === CONTAINER) {
      for (const child of component.components) {
        walk(child);
      }
    }
  };
  for (const component of components) {
    walk(component);
  }
  return length;
}

export function flattenDiscordComponents(components: unknown): string {
  if (!Array.isArray(components)) {
    return "";
  }
  const parts: string[] = [];
  const walk = (component: unknown) => {
    if (!component || typeof component !== "object") {
      return;
    }
    const item = component as {
      type?: number;
      content?: string;
      components?: unknown[];
      items?: Array<{ media?: { url?: string } }>;
    };
    if (typeof item.content === "string" && item.content.trim()) {
      parts.push(item.content);
    }
    for (const child of item.components ?? []) {
      walk(child);
    }
  };
  for (const component of components) {
    walk(component);
  }
  return parts.join("\n").trim();
}

function cardBlock(card: RoadmapCard, titleSuffix = ""): CardBlock {
  const title = card.name.trim() || "Untitled card";
  const labels = labelText(card);
  const summary = summarizeDescription(card.desc);
  const imageUrl = discordCoverUrl(card);
  const titleLine = `• **${title}**${titleSuffix}`;
  const children: Array<DiscordTextDisplay | DiscordMediaGallery> = [textDisplay(titleLine)];
  if (labels) {
    children.push(textDisplay(labels));
  }
  if (imageUrl) {
    children.push({
      type: MEDIA_GALLERY,
      items: [{ media: { url: imageUrl }, description: title }],
    });
  }
  if (summary) {
    children.push(textDisplay(summaryBox(summary)));
  }

  const container: DiscordContainer = {
    type: CONTAINER,
    components: children,
  };
  const accent = cardAccent(card);
  if (accent !== undefined) {
    container.accent_color = accent;
  }

  const text = [titleLine, labels, summary ? summaryBox(summary) : ""].filter(Boolean).join("\n");
  return {
    components: [container],
    text,
    textLength: textLength([container]),
    componentCount: countComponents([container]),
  };
}

function isWelcomeCard(card: RoadmapCard): boolean {
  return /welcome to project icarus/i.test(card.name);
}

function boardBlocks(payload: RoadmapPayload): CardBlock[] {
  const welcome = payload.lists.flatMap((list) => list.cards).find(isWelcomeCard);
  const link = `**[Roadmap](${TRELLO_BOARD_SHORT_URL})**`;
  const blocks: CardBlock[] = [];

  let title = heading(payload.board.name);
  if (payload.stale) {
    title += "\n*Trello could not be refreshed. Showing the last cached roadmap.*";
  }

  if (welcome) {
    const card = cardBlock(welcome, ` - ${link}`);
    blocks.push({
      components: [textDisplay(title), ...card.components],
      text: `${title}\n\n${card.text}`,
      textLength: title.length + card.textLength,
      componentCount: 1 + card.componentCount,
    });
  } else {
    const content = `${title}\n\n${link}`;
    blocks.push({
      components: [textDisplay(content)],
      text: content,
      textLength: content.length,
      componentCount: 1,
    });
  }

  for (const list of payload.lists) {
    const listHeading = heading(list.name);
    const cards = list.cards.filter((card) => card !== welcome);
    if (cards.length === 0) {
      const content = `${listHeading}\n*No cards*`;
      blocks.push({
        components: [textDisplay(content)],
        text: content,
        textLength: content.length,
        componentCount: 1,
        listHeading,
        startsList: true,
      });
      continue;
    }

    cards.forEach((entry, index) => {
      const card = cardBlock(entry);
      if (index === 0) {
        blocks.push({
          components: [textDisplay(listHeading), ...card.components],
          text: `${listHeading}\n${card.text}`,
          textLength: listHeading.length + card.textLength,
          componentCount: 1 + card.componentCount,
          listHeading,
          startsList: true,
        });
        return;
      }
      blocks.push({ ...card, listHeading });
    });
  }

  return blocks;
}

function postFrom(components: DiscordComponent[], text: string): RoadmapSummaryPost {
  return {
    flags: COMPONENTS_V2_FLAG,
    components,
    text: text.trim(),
  };
}

export function packRoadmapPosts(blocks: CardBlock[]): RoadmapSummaryPost[] {
  const posts: RoadmapSummaryPost[] = [];
  let components: DiscordComponent[] = [];
  let texts: string[] = [];
  let chars = 0;
  let count = 0;

  const flush = () => {
    if (components.length > 0) {
      posts.push(postFrom(components, texts.join("\n\n")));
    }
    components = [];
    texts = [];
    chars = 0;
    count = 0;
  };

  for (const block of blocks) {
    const needsContinue = Boolean(block.listHeading && !block.startsList && components.length === 0);
    const prefix = needsContinue && block.listHeading ? continuationHeading(block.listHeading) : "";
    const extraComponents = prefix ? 1 : 0;
    const extraChars = prefix.length;
    const nextChars = chars + extraChars + block.textLength;
    const nextCount = count + extraComponents + block.componentCount;

    if (
      components.length > 0 &&
      (nextChars > DISCORD_COMPONENT_TEXT_LIMIT || nextCount > DISCORD_COMPONENT_LIMIT)
    ) {
      flush();
    }

    const continued = Boolean(block.listHeading && !block.startsList && components.length === 0);
    if (continued && block.listHeading) {
      const headingText = continuationHeading(block.listHeading);
      components.push(textDisplay(headingText));
      texts.push(headingText);
      chars += headingText.length;
      count += 1;
    }

    components.push(...block.components);
    texts.push(block.text);
    chars += block.textLength;
    count += block.componentCount;
  }

  flush();
  return posts.length > 0
    ? posts
    : [
        postFrom(
          [textDisplay("The Trello roadmap is unavailable right now. No cached board is available.")],
          "The Trello roadmap is unavailable right now. No cached board is available.",
        ),
      ];
}

export function buildRoadmapSummaryPosts(source: RoadmapSummarySource): RoadmapSummaryPost[] {
  if (source.kind === "unavailable") {
    const text = "The Trello roadmap is unavailable right now. No cached board is available.";
    return [postFrom([textDisplay(text)], text)];
  }
  return packRoadmapPosts(boardBlocks(source.payload));
}

export function roadmapPostCompareText(post: RoadmapSummaryPost): string {
  return flattenDiscordComponents(post.components) || post.text;
}

export function buildRoadmapSummaryMessages(source: RoadmapSummarySource): string[] {
  return buildRoadmapSummaryPosts(source).map((post) => roadmapPostCompareText(post));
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

export function previewDiscordText(text: string): string {
  return text.replace(/\u001b\[(?:0|1;\d+)m/g, "");
}
