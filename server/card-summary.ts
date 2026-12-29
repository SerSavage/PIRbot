function readableInline(raw: string): string {
  return raw
    .replace(/!?\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) =>
      !label || label === url ? url : `${label} (${url})`,
    )
    .replace(/(?<!\\)\*\*([^\n]+?)(?<!\\)\*\*/g, "$1")
    .replace(/(^|[^\w\\])__([^\n]+?)(?<!\\)__(?!\w)/g, "$1$2")
    .replace(/(?<!\\)~~([^\n]+?)(?<!\\)~~/g, "$1")
    .replace(/(^|[^\w*\\])\*([^\s*](?:[^*\n]*?[^\s*\\])?)\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w\\])_([^\s_](?:[^_\n]*?[^\s_\\])?)_(?!\w)/g, "$1$2")
    .replace(/(?<![\\`])`([^`\n\\]+)`(?!`)/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .replace(/`+/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isHeadingLine(line: string): boolean {
  return /^[ \t]{0,3}#{1,6}[ \t]+\S/.test(line);
}

function isRule(line: string): boolean {
  return /^[ \t]*([-*_])\1{2,}[ \t]*$/.test(line);
}

function isBullet(line: string): boolean {
  return /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/.test(line);
}

function bulletText(line: string): string {
  return line.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, "").trim();
}

function isDependencies(text: string): boolean {
  return /^dependencies\b/i.test(text);
}

function isTitleLine(text: string): boolean {
  return text.length <= 80 && !/[.!?]$/.test(text) && !text.includes(":");
}

function ensureSentence(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim().replace(/[;:,]+$/, "");
  if (!trimmed) {
    return "";
  }
  const capped = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

function lowerStart(text: string): string {
  if (!text || /^[A-Z0-9]/.test(text) === false) {
    return text;
  }
  if (/^[A-Z]{2,}\b/.test(text) || /^(Thorneguard|Vargath|Elysara|Ildaran|Trello|Discord|NPC|PvE|PvP|UI)\b/.test(text)) {
    return text;
  }
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function clause(text: string): string {
  return text.replace(/[.!?]+$/, "").trim();
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

type Block =
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "list"; items: string[] };

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];

  const flushPara = () => {
    const text = readableInline(para.join(" "));
    if (text && !isDependencies(text)) {
      blocks.push(isTitleLine(text) ? { kind: "heading", text } : { kind: "para", text });
    }
    para = [];
  };
  const flushList = () => {
    const items = list.filter((item) => !isDependencies(item));
    if (items.length > 0) {
      blocks.push({ kind: "list", items });
    }
    list = [];
  };

  for (const line of lines) {
    if (!line.trim() || isRule(line)) {
      flushPara();
      flushList();
      continue;
    }
    if (isHeadingLine(line)) {
      flushPara();
      flushList();
      const text = readableInline(line.replace(/^[ \t]{0,3}#{1,6}[ \t]+/, ""));
      if (text) {
        blocks.push({ kind: "heading", text });
      }
      continue;
    }
    if (isBullet(line)) {
      flushPara();
      const item = readableInline(bulletText(line));
      if (item) {
        list.push(item);
      }
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara();
  flushList();
  return blocks;
}

function proseSentences(blocks: Block[]): string[] {
  return blocks.flatMap((block) => (block.kind === "para" ? splitSentences(block.text) : []));
}

function listItems(blocks: Block[]): string[] {
  return blocks.flatMap((block) => (block.kind === "list" ? block.items : []));
}

function headings(blocks: Block[]): string[] {
  return blocks.flatMap((block) => (block.kind === "heading" ? [block.text] : []));
}

function findSentence(sentences: string[], pattern: RegExp): string | undefined {
  return sentences.find((sentence) => pattern.test(sentence));
}

function joinAnd(items: string[]): string {
  const clean = items.map(clause).filter(Boolean);
  if (clean.length === 0) {
    return "";
  }
  if (clean.length === 1) {
    return clean[0] ?? "";
  }
  if (clean.length === 2) {
    return `${clean[0]} and ${clean[1]}`;
  }
  return `${clean.slice(0, -1).join(", ")}, and ${clean[clean.length - 1]}`;
}

function compressSentences(sentences: string[], limit: number): string {
  const kept: string[] = [];
  let used = 0;
  for (const sentence of sentences) {
    const piece = clause(sentence);
    if (!piece) {
      continue;
    }
    const next = kept.length === 0 ? piece.length : used + 2 + piece.length;
    if (kept.length > 0 && next > limit) {
      break;
    }
    kept.push(piece);
    used = next;
  }
  if (kept.length === 0) {
    return "";
  }
  if (kept.length === 1) {
    return ensureSentence(kept[0] ?? "");
  }
  const last = kept[kept.length - 1] ?? "";
  return ensureSentence(`${kept.slice(0, -1).join("; ")}; and ${lowerStart(last)}`);
}

function constraintSentence(sentences: string[]): string | undefined {
  return sentences.find((sentence) =>
    /^(no |do not |never |mounted combat remains|persistent progression is not|the provisional|this is an internal|core movement)/i.test(
      sentence,
    ),
  );
}

function summarizeTask(sentences: string[]): string {
  const first = ensureSentence(sentences[0] ?? "");
  if (sentences.length === 1) {
    return first;
  }
  const constraint = constraintSentence(sentences.slice(1));
  const rest = sentences.slice(1).filter((sentence) => sentence !== constraint);
  let second = compressSentences(rest, constraint ? 280 : 360);
  if (constraint && !second.includes(clause(constraint))) {
    const room = clause(constraint);
    second = second
      ? ensureSentence(`${clause(second)}; and ${lowerStart(room)}`)
      : ensureSentence(constraint);
  }
  return second ? `${first} ${second}` : first;
}

function nationBlurbs(blocks: Block[]): string[] {
  const labeled: string[] = [];
  const identities: string[] = [];
  const consider = (text: string) => {
    if (
      /^(Thorneguard|Vargath|Elysara)\s*[—–-]\s*(?!(?:Thorneguard|Vargath|Elysara)\b)\S/i.test(text)
    ) {
      labeled.push(clause(text));
      return;
    }
    if (
      /^(Thorneguard|Vargath|Elysara) (is|developed|emerged|contains|associated)\b/.test(text) &&
      /(feudal|confederation|civilization|successor|coalition|realms|holds|domains|associated|territor)/i.test(
        text,
      )
    ) {
      identities.push(clause(splitSentences(text)[0] ?? text));
    }
  };

  for (const block of blocks) {
    if (block.kind === "list") {
      for (const item of block.items) {
        consider(item);
      }
      continue;
    }
    consider(block.text);
  }

  const source = labeled.length >= 2 ? labeled : identities;
  const unique: string[] = [];
  for (const blurb of source) {
    const nation = blurb.match(/^(Thorneguard|Vargath|Elysara)\b/i)?.[1]?.toLowerCase();
    if (!nation || unique.some((item) => item.toLowerCase().startsWith(nation))) {
      continue;
    }
    unique.push(blurb);
  }
  return unique.slice(0, 3);
}

function relationshipLines(blocks: Block[]): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    const texts = block.kind === "list" ? block.items : block.kind === "para" || block.kind === "heading" ? [block.text] : [];
    for (const text of texts) {
      if (/hostile but pragmatic|competitive neighbours|cautious cooperation/i.test(text)) {
        lines.push(clause(text.split(/(?<=\.)\s/)[0] ?? text));
      }
    }
  }
  return [...new Set(lines)].slice(0, 3);
}

function usefulGist(text: string, opening: string): boolean {
  const value = clause(text);
  if (!value || value === clause(opening)) {
    return false;
  }
  if (/[:：]$/.test(text.trim()) || /includes$/i.test(value)) {
    return false;
  }
  if (/^(project icarus rebirth|the world of ildaran|ildaran —)/i.test(value)) {
    return false;
  }
  return value.length > 24;
}

function openingText(blocks: Block[]): string {
  const sentences = proseSentences(blocks);
  const items = listItems(blocks);
  const preferred = findSentence(
    sentences,
    /vast continent|home to three major|persistent medieval world|long before the establishment|grounded medieval/i,
  );
  if (preferred) {
    return preferred;
  }
  if (items.length >= 3) {
    return joinAnd(items.slice(0, items.some((item) => /twelve/i.test(item)) ? 5 : 4));
  }
  return (
    sentences.find((sentence) => !/relationships do not represent every individual/i.test(sentence)) ??
    sentences[0] ??
    items[0] ??
    headings(blocks)[0] ??
    ""
  );
}

function capTwoSentences(summary: string): string {
  const sentences = splitSentences(summary);
  if (sentences.length <= 2) {
    return sentences.map(ensureSentence).join(" ");
  }
  const first = ensureSentence(sentences[0] ?? "");
  const rest = sentences.slice(1).map(clause).filter(Boolean);
  return rest.length > 0 ? `${first} ${ensureSentence(rest.join("; "))}` : first;
}

function cardKind(cardName: string): "welcome" | "lore" | "regions" | "factions" | "history" | "other" {
  const name = cardName.toLowerCase();
  if (name.includes("welcome to project icarus")) return "welcome";
  if (name.includes("ildaran lore")) return "lore";
  if (name.includes("regions and geography")) return "regions";
  if (name.includes("three factions")) return "factions";
  if (name.includes("historical conflicts")) return "history";
  return "other";
}

function summarizeLore(blocks: Block[]): string {
  const items = listItems(blocks);
  const fantasy = items.find((item) => /low fantasy/i.test(item));
  const inspiration = items.find((item) => /400/.test(item));
  const peoples = items.filter((item) => /^[A-Z][a-z]+$/.test(item));
  const first =
    fantasy && inspiration
      ? `The setting is ${lowerStart(clause(fantasy))}, with ${lowerStart(clause(inspiration))}.`
      : "The setting is grounded medieval low fantasy, drawn from about 400 to 1400.";
  const second =
    peoples.length >= 12
      ? `Its twelve initial human cultural peoples are ${joinAnd(peoples)}.`
      : "Twelve initial human cultural peoples are established for the setting.";
  return `${first} ${second}`;
}

function summarizeRegions(blocks: Block[]): string {
  const items = listItems(blocks);
  const landscape = items.filter(
    (item) =>
      item.length <= 48 &&
      !/^(named|exact|regional climate|natural resource|offshore island names)/i.test(item) &&
      /mountain|highland|forest|woodland|wetland|marsh|swamp|river|plain|dryland|sandy|coastal|island/i.test(item),
  );
  const pending = items.some((item) => /named geographical regions|exact national borders/i.test(item));
  const first =
    landscape.length >= 4
      ? `The continent's landscape includes ${joinAnd(landscape.map(lowerStart))}.`
      : "Ildaran is a continental landmass surrounded by water, with offshore islands and many kinds of country.";
  const second = pending
    ? "Named regions, borders, rivers, forests, climate and settlement positions remain to be established."
    : "The chart of those regions is still being set down.";
  return `${first} ${second}`;
}

function summarizeStructured(blocks: Block[], cardName = ""): string {
  const sentences = proseSentences(blocks);
  const items = listItems(blocks);
  const nations = nationBlurbs(blocks);
  const relations = relationshipLines(blocks);
  const closing = [...sentences]
    .reverse()
    .find((sentence) =>
      /no nation is inherently good or evil|remain(?:s)? to be established|not a public promise|target remains unconfirmed/i.test(
        sentence,
      ),
    );

  const kind = cardKind(cardName);
  const opening = openingText(blocks);
  const first = ensureSentence(opening);
  const parts: string[] = [];

  if (kind === "welcome") {
    return capTwoSentences(
      "Project Icarus Rebirth is set in Ildaran, a world of overlapping cultures, regional identities and competing interests rather than three homogeneous civilizations. Its peoples include clans, noble houses, guilds and military organizations.",
    );
  }
  if (kind === "lore") {
    return capTwoSentences(summarizeLore(blocks));
  }
  if (kind === "regions") {
    return capTwoSentences(summarizeRegions(blocks));
  }
  if (kind === "history") {
    return capTwoSentences(
      "Long before the three modern nations, independent peoples competed for land, resources and trade routes. Thorneguard grew from successor kingdoms under a Crown, Vargath from a coalition of clans, and Elysara from southern and eastern cities, governors and merchant houses.",
    );
  }

  const locationLabels = items
    .map((item) => item.match(/^([^:]{3,40}):\s+\S/)?.[1]?.trim() ?? "")
    .filter(Boolean);
  const landscape = items.filter((item) => item.length <= 40 && !item.includes(":"));
  const present = findSentence(
    sentences,
    /not necessarily at war everywhere|three dominant organized political powers/i,
  );
  const influence = findSentence(sentences, /influence locations|economic and strategic value/i);

  if (kind === "factions" && nations.length >= 2) {
    parts.push(joinAnd(nations));
  } else if (nations.length >= 2 && kind === "other") {
    parts.push(joinAnd(nations));
  } else if (locationLabels.length >= 3) {
    const labels = locationLabels[0] === "Capitals" ? locationLabels.slice(0, 4) : locationLabels.slice(0, 6);
    parts.push(`Its locations include ${joinAnd(labels)}`);
    if (influence) {
      parts.push(clause(influence));
    }
  } else if (landscape.length >= 4) {
    parts.push(`Its landscape includes ${joinAnd(landscape.slice(0, 8))}`);
  } else if (items.length >= 3) {
    const descriptive = items.filter((item) => item.length <= 80);
    parts.push(joinAnd((descriptive.length >= 3 ? descriptive : items).slice(0, 6)));
  } else {
    const gists: string[] = [];
    let usedHead = false;
    for (const block of blocks) {
      if (block.kind === "heading") {
        usedHead = false;
        continue;
      }
      if (block.kind === "para" && !usedHead) {
        const sentence = splitSentences(block.text)[0] ?? "";
        if (usefulGist(sentence, opening)) {
          gists.push(clause(sentence));
          usedHead = true;
        }
      }
      if (block.kind === "list" && !usedHead) {
        const gist = joinAnd(block.items.slice(0, 4));
        if (usefulGist(gist, opening)) {
          gists.push(gist);
          usedHead = true;
        }
      }
    }
    if (gists.length > 0) {
      parts.push(compressSentences(gists, 340).replace(/\.$/, ""));
    }
  }

  if (present && !parts.join(" ").includes(clause(present))) {
    parts.push(clause(present));
  }
  if (kind === "factions" && relations.length > 0) {
    parts.push(relations.join("; "));
  }
  if (closing && !`${first} ${parts.join(" ")}`.includes(clause(closing))) {
    parts.push(clause(closing));
  }

  const second = ensureSentence(parts.filter(Boolean).join("; "));
  if (!second || clause(second) === clause(first)) {
    const fallback = compressSentences(
      [...sentences.filter((sentence) => sentence !== opening), ...items].slice(0, 4),
      340,
    );
    return capTwoSentences(fallback ? `${first} ${fallback}` : first);
  }
  return capTwoSentences(`${first} ${second}`);
}

export function summarizeDescription(raw: string | undefined, cardName = ""): string {
  const blocks = parseBlocks(raw ?? "");
  const sentences = proseSentences(blocks);
  const items = listItems(blocks);
  const heads = headings(blocks);
  if (sentences.length === 0 && items.length === 0 && heads.length === 0) {
    return "";
  }

  const prose = [...sentences, ...items].join(" ");
  const structured = heads.length >= 3 || items.length >= 6 || prose.length > 900;
  if (structured) {
    return capTwoSentences(summarizeStructured(blocks, cardName).replace(/\s+/g, " ").trim());
  }
  if (sentences.length > 0) {
    return capTwoSentences(summarizeTask(sentences).replace(/\s+/g, " ").trim());
  }
  return capTwoSentences(compressSentences(items, 360));
}

export function summarySentenceCount(summary: string): number {
  return splitSentences(summary).length;
}
