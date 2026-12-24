#!/usr/bin/env node
/**
 * Hits a running local server and the public Trello board.
 * Usage: node scripts/test-api.mjs [baseUrl]
 */

import { config as loadEnv } from "dotenv";

loadEnv();

const base = process.argv[2] || "http://127.0.0.1:3000";

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertNoSecrets(encoded) {
  const secrets = [process.env.TRELLO_API_KEY, process.env.TRELLO_API_TOKEN, process.env.DISCORD_CLIENT_SECRET, process.env.DISCORD_BOT_TOKEN]
    .map((value) => (value || "").trim())
    .filter(Boolean);
  for (const secret of secrets) {
    assert(!encoded.includes(secret), "response contained a configured secret");
  }
}

await check("public Trello board JSON", async () => {
  const response = await fetch("https://api.trello.com/1/boards/jzckf5pd?fields=name,shortLink");
  assert(response.ok, `HTTP ${response.status}`);
  const board = await response.json();
  assert(board.shortLink === "jzckf5pd", "unexpected board");
});

await check("authenticated Trello board fetch", async () => {
  const key = (process.env.TRELLO_API_KEY || "").trim();
  const token = (process.env.TRELLO_API_TOKEN || "").trim();
  if (!key || !token) {
    console.log("SKIP authenticated Trello board fetch (server credentials not set)");
    return;
  }
  const params = new URLSearchParams({
    fields: "name,shortLink",
    key,
    token,
  });
  const response = await fetch(`https://api.trello.com/1/boards/jzckf5pd?${params.toString()}`);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${text.slice(0, 80)}`);
  }
  const board = JSON.parse(text);
  assert(board.shortLink === "jzckf5pd", "unexpected board");
});

await check("GET /api/health", async () => {
  const response = await fetch(`${base}/api/health`);
  assert(response.ok, `HTTP ${response.status}`);
  const body = await response.json();
  assert(body.ok === true, "health not ok");
  const encoded = JSON.stringify(body);
  assert(!/trello.*token|client_secret|bot_token/i.test(encoded), "health leaked a secret field");
  assertNoSecrets(encoded);
});

await check("GET /api/config has no secrets", async () => {
  const response = await fetch(`${base}/api/config`);
  assert(response.ok, `HTTP ${response.status}`);
  const body = await response.json();
  assert(!("discordClientSecret" in body), "config exposed client secret");
  assert(!("trelloApiToken" in body), "config exposed Trello token");
  assertNoSecrets(JSON.stringify(body));
});

await check("GET /api/roadmap", async () => {
  const response = await fetch(`${base}/api/roadmap`);
  assert(response.ok, `HTTP ${response.status}`);
  const body = await response.json();
  assert(body.board?.shortLink === "jzckf5pd", "wrong board");
  assert(Array.isArray(body.lists) && body.lists.length > 0, "no lists");
  const cards = body.lists.flatMap((list) => list.cards);
  assert(cards.length > 0, "no cards");
  const encoded = JSON.stringify(body);
  assert(!/[?&](key|token)=/i.test(encoded), "roadmap payload contained credential query params");
  assertNoSecrets(encoded);
  assert(cards.every((card) => typeof card.shortUrl === "string" && card.shortUrl.includes("trello.com")), "missing card links");
});

await check("GET /api/roadmap rejects client board IDs", async () => {
  const response = await fetch(`${base}/api/roadmap?boardId=other`);
  assert(response.status === 400, `expected 400, got ${response.status}`);
});

await check("GET /api/roadmap/last-updated", async () => {
  const response = await fetch(`${base}/api/roadmap/last-updated`);
  assert(response.ok, `HTTP ${response.status}`);
  const body = await response.json();
  assert(body.hasCache === true, "expected cache after roadmap fetch");
  assert(typeof body.fetchedAt === "string", "missing fetchedAt");
});

await check("write methods are rejected", async () => {
  const response = await fetch(`${base}/api/roadmap`, { method: "POST" });
  assert(response.status === 405, `expected 405, got ${response.status}`);
});

await check("cover media proxy", async () => {
  const roadmap = await (await fetch(`${base}/api/roadmap`)).json();
  const cover = roadmap.lists.flatMap((list) => list.cards).find((card) => card.cover?.imageUrl);
  if (!cover) {
    console.log("SKIP cover media proxy (no image cover on the live board)");
    return;
  }
  const response = await fetch(`${base}${cover.cover.imageUrl}`);
  assert(response.ok, `HTTP ${response.status}`);
  const type = response.headers.get("content-type") || "";
  assert(type.startsWith("image/"), `unexpected content type ${type}`);
});

await check("frontend index is served", async () => {
  const response = await fetch(`${base}/`);
  assert(response.ok, `HTTP ${response.status}`);
  const html = await response.text();
  assert(html.includes("PROJECT ICARUS"), "index missing title");
});

await check("Activity document can be embedded by Discord", async () => {
  const response = await fetch(`${base}/`);
  assert(response.ok, `HTTP ${response.status}`);
  const frameOptions = response.headers.get("x-frame-options");
  assert(!frameOptions, `GET / still sends X-Frame-Options: ${frameOptions}`);
  const csp = response.headers.get("content-security-policy") || "";
  assert(csp.includes("frame-ancestors"), "GET / is missing a frame-ancestors policy");
  assert(csp.includes("https://discord.com"), "frame-ancestors does not allow discord.com");
  assert(csp.includes("https://*.discordsays.com"), "frame-ancestors does not allow discordsays.com");
  const coop = (response.headers.get("cross-origin-opener-policy") || "").toLowerCase();
  assert(coop !== "same-origin", "GET / still sends Cross-Origin-Opener-Policy: same-origin");
});
