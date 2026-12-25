import "./load-env.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { cacheSnapshot, getLastUpdated, getRoadmap } from "./cache.js";
import { ACTIVITY_TITLE, config, discordOAuthConfigured, trelloAuthConfigured } from "./config.js";
import { registerGuildCommands } from "./commands.js";
import { exchangeDiscordCode, handleInteractions } from "./discord.js";
import { startSummaryWatch } from "./summary-watch.js";
import { log } from "./log.js";
import { isAllowedTrelloMediaUrl, stripCredentialParams, withServerTrelloAuth } from "./urls.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(__dirname, "../client");

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Discord loads Activities in an iframe on discord.com / discordsays.com.
// Helmet's default X-Frame-Options: SAMEORIGIN blocks that embed and leaves a blank panel.
// frame-ancestors replaces X-Frame-Options in current browsers and keeps other sites from framing the Activity.
const activityFrameAncestors = [
  "'self'",
  "https://discord.com",
  "https://*.discord.com",
  "https://discordapp.com",
  "https://*.discordapp.com",
  "https://discordsays.com",
  "https://*.discordsays.com",
];

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        // Keep the previous open resource policy. Only frame-ancestors is added,
        // so the Activity can load its own scripts, styles, and API calls.
        defaultSrc: helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc,
        frameAncestors: activityFrameAncestors,
      },
    },
    crossOriginEmbedderPolicy: false,
    // The Embedded App SDK handshake uses postMessage with the Discord parent frame.
    // COOP same-origin can isolate that frame and break the handshake.
    crossOriginOpenerPolicy: { policy: "unsafe-none" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    xFrameOptions: false,
  }),
);

const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

app.use("/api", apiLimiter);

app.post(
  "/api/interactions",
  express.raw({ type: "application/json", limit: "1mb" }),
  (req, res, next) => {
    handleInteractions(req, res).catch(next);
  },
);

app.use(express.json({ limit: "32kb" }));

function rejectClientBoardId(req: express.Request, res: express.Response, next: express.NextFunction) {
  const banned = ["board", "boardId", "board_id", "idBoard", "trelloBoardId"];
  const queryHit = banned.some((key) => Object.prototype.hasOwnProperty.call(req.query, key));
  const body =
    req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : undefined;
  const bodyHit = Boolean(body && banned.some((key) => Object.prototype.hasOwnProperty.call(body, key)));
  if (queryHit || bodyHit) {
    res.status(400).json({ error: "Client-supplied board IDs are not accepted" });
    return;
  }
  next();
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "pir-roadmap-activity",
    title: ACTIVITY_TITLE,
    trello: {
      board: config.trelloBoardId,
      authenticated: trelloAuthConfigured(),
      cache: cacheSnapshot(),
    },
    discord: {
      clientIdConfigured: Boolean(config.discordClientId),
      oauthConfigured: discordOAuthConfigured(),
      interactionsConfigured: Boolean(config.discordPublicKey),
    },
  });
});

app.get("/api/config", (_req, res) => {
  res.json({
    discordClientId: config.discordClientId || null,
    title: ACTIVITY_TITLE,
    boardUrl: "https://trello.com/b/jzckf5pd/project-icarus-rebirth-development-roadmap",
  });
});

app.get("/api/roadmap", rejectClientBoardId, async (req, res) => {
  try {
    const force = req.query.refresh === "1";
    const payload = await getRoadmap({ force });
    res.setHeader("Cache-Control", "no-store");
    res.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Roadmap unavailable";
    log.error("roadmap_unavailable", { reason: message });
    res.status(502).json({
      error: "Unable to load the Trello roadmap",
      stale: false,
    });
  }
});

app.get("/api/roadmap/last-updated", rejectClientBoardId, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(getLastUpdated());
});

app.post("/api/token", async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!code) {
    res.status(400).json({ error: "Missing authorization code" });
    return;
  }
  if (!discordOAuthConfigured()) {
    res.status(503).json({ error: "Discord OAuth is not configured on the server" });
    return;
  }

  try {
    const accessToken = await exchangeDiscordCode(code);
    res.json({ access_token: accessToken });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Token exchange failed";
    log.warn("token_route_failed", { reason: message });
    res.status(502).json({ error: "Discord authentication failed" });
  }
});

app.get("/api/media", async (req, res) => {
  const raw = typeof req.query.src === "string" ? req.query.src : "";
  const cleaned = stripCredentialParams(raw);
  if (!cleaned || !isAllowedTrelloMediaUrl(cleaned)) {
    res.status(400).json({ error: "Media URL is not allowed" });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.mediaTimeoutMs);

  try {
    const upstream = await fetch(
      withServerTrelloAuth(cleaned, config.trelloApiKey, config.trelloApiToken),
      {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: { Accept: "image/*" },
      },
    );

    if (!upstream.ok) {
      res.status(502).json({ error: "Unable to load cover image" });
      return;
    }

    const contentType = upstream.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      res.status(415).json({ error: "Cover resource is not an image" });
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.byteLength > config.mediaMaxBytes) {
      res.status(413).json({ error: "Cover image is too large" });
      return;
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Media fetch failed";
    log.warn("media_fetch_failed", { reason: message });
    res.status(502).json({ error: "Unable to load cover image" });
  } finally {
    clearTimeout(timer);
  }
});

app.all("/api/roadmap", (_req, res) => {
  res.status(405).json({ error: "Read-only API" });
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(express.static(clientDir, { index: false, fallthrough: true, maxAge: "1h" }));

app.get("*", (_req, res) => {
  res.sendFile(path.join(clientDir, "index.html"), (error) => {
    if (error) {
      res.status(503).send("Frontend build is missing. Run npm run build.");
    }
  });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : "Internal error";
  log.error("unhandled_error", { reason: message });
  res.status(500).json({ error: "Internal server error" });
});

const server = app.listen(config.port, "0.0.0.0", () => {
  log.info("server_started", {
    port: config.port,
    host: "0.0.0.0",
    nodeEnv: config.nodeEnv,
    board: config.trelloBoardId,
    trelloAuth: trelloAuthConfigured(),
  });
  void registerGuildCommands().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : "Discord command registration failed";
    log.error("discord_command_registration_failed", { reason });
  });
  startSummaryWatch();
});

function shutdown(signal: string) {
  log.info("server_shutdown", { signal });
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
