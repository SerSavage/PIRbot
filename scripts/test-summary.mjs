#!/usr/bin/env node
/**
 * Checks the Discord roadmap summary against the live cached board shape.
 * Usage: node scripts/test-summary.mjs [baseUrl]
 */

import {
  buildRoadmapSummaryMessages,
  roadmapFingerprint,
  summaryContainsEveryCard,
} from "../dist/server/summary.js";

const base = process.argv[2] || "http://127.0.0.1:3000";
const LIMIT = 2000;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const response = await fetch(`${base}/api/roadmap`);
if (!response.ok) {
  throw new Error(`roadmap HTTP ${response.status}`);
}
const payload = await response.json();
const messages = buildRoadmapSummaryMessages({ kind: "board", payload });

assert(messages.length >= 1, "summary produced no messages");
assert(messages.every((message) => message.length <= LIMIT), "a summary message exceeded Discord's limit");
assert(messages[0].includes(payload.board.name), "summary missing board name");
assert(messages.some((message) => message.includes(payload.board.url)), "summary missing board link");
assert(summaryContainsEveryCard(payload, messages), "summary omitted a live list or card");
assert(!/[?&](key|token)=/i.test(messages.join("\n")), "summary contained credential query params");

const staleMessages = buildRoadmapSummaryMessages({
  kind: "board",
  payload: { ...payload, stale: true },
});
assert(
  staleMessages[0].includes("last cached roadmap"),
  "stale summary did not say the cached board was used",
);
assert(summaryContainsEveryCard(payload, staleMessages), "stale summary omitted a live list or card");
assert(
  roadmapFingerprint(payload) === roadmapFingerprint({ ...payload, stale: true, fetchedAt: "changed" }),
  "fingerprint changed when only cache metadata changed",
);
assert(messages.at(-1)?.includes(`Summary id: ${roadmapFingerprint(payload)}`), "summary missing fingerprint");
const renamed = {
  ...payload,
  lists: payload.lists.map((list, index) =>
    index === 0
      ? { ...list, cards: list.cards.map((card, cardIndex) => (cardIndex === 0 ? { ...card, name: `${card.name} changed` } : card)) }
      : list,
  ),
};
assert(roadmapFingerprint(payload) !== roadmapFingerprint(renamed), "fingerprint ignored a card title change");

const unavailable = buildRoadmapSummaryMessages({ kind: "unavailable" });
assert(unavailable.length === 1, "unavailable summary should be one message");
assert(/unavailable/i.test(unavailable[0]), "unavailable summary did not say Trello was unavailable");
assert(!unavailable[0].includes("PRE-ALPHA"), "unavailable summary invented cards");

const oversized = buildRoadmapSummaryMessages({
  kind: "board",
  payload: {
    ...payload,
    lists: [
      {
        id: "list",
        name: "LONG",
        pos: 1,
        cards: Array.from({ length: 80 }, (_, index) => ({
          id: String(index),
          name: `Card ${index} ${"title ".repeat(8)}`.trim(),
          desc: "",
          pos: index,
          due: null,
          dueComplete: false,
          shortUrl: "https://trello.com/c/example",
          labels: [{ id: "l", name: "LABEL", color: null }],
          cover: null,
        })),
      },
    ],
  },
});
assert(oversized.length > 1, "oversized board was not split across messages");
assert(oversized.every((message) => message.length <= LIMIT), "split message exceeded Discord's limit");
assert(
  oversized.join("\n").includes("Card 79"),
  "split summary dropped a card",
);

console.log(
  `PASS summary messages=${messages.length} chars=${messages.map((message) => message.length).join(",")}`,
);
