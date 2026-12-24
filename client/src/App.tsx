import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchConfig, fetchRoadmap, isDiscordActivity } from "./api";
import { connectDiscord, type DiscordSession } from "./discord";
import { Markdown } from "./markdown";
import type { LaunchContext, RoadmapCard, RoadmapList, RoadmapPayload } from "./types";

const LABEL_COLORS: Record<string, string> = {
  green: "#216e4e",
  green_dark: "#164b35",
  green_light: "#4bce97",
  yellow: "#7f5f01",
  yellow_dark: "#533f04",
  yellow_light: "#c9a227",
  orange: "#9e4c00",
  orange_dark: "#693200",
  orange_light: "#e07b00",
  red: "#ae2e24",
  red_dark: "#5d1f1a",
  red_light: "#e2483d",
  purple: "#5e4db2",
  purple_dark: "#352c63",
  purple_light: "#8270db",
  blue: "#0055cc",
  blue_dark: "#09326c",
  blue_light: "#1d7afc",
  sky: "#206a83",
  sky_dark: "#164555",
  sky_light: "#2b88a8",
  lime: "#4c6b1f",
  lime_dark: "#37471f",
  lime_light: "#6a9a23",
  pink: "#943d73",
  pink_dark: "#50253f",
  pink_light: "#cd519d",
  black: "#3d474f",
  black_dark: "#242c33",
  black_light: "#596773",
};

const COVER_COLORS: Record<string, string> = {
  green: "#4bce97",
  yellow: "#f5cd47",
  orange: "#fea362",
  red: "#f87168",
  purple: "#9f8fef",
  blue: "#579dff",
  sky: "#6cc3e0",
  lime: "#94c748",
  pink: "#e774bb",
  black: "#8590a2",
};

type BootState =
  | { status: "loading"; message: string }
  | { status: "error"; message: string }
  | { status: "ready" };

function formatUpdated(iso: string | null): string {
  if (!iso) {
    return "Not updated yet";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

function formatDue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function dueClass(card: RoadmapCard): string {
  if (!card.due) {
    return "";
  }
  if (card.dueComplete) {
    return "due complete";
  }
  return new Date(card.due).getTime() < Date.now() ? "due overdue" : "due";
}

export function App() {
  const [boot, setBoot] = useState<BootState>({ status: "loading", message: "Starting…" });
  const [session, setSession] = useState<DiscordSession | null>(null);
  const [launch, setLaunch] = useState<LaunchContext>({
    inDiscord: false,
    guildId: null,
    channelId: null,
    instanceId: null,
    platform: null,
  });
  const [roadmap, setRoadmap] = useState<RoadmapPayload | null>(null);
  const [boardUrl, setBoardUrl] = useState(
    "https://trello.com/b/jzckf5pd/project-icarus-rebirth-development-roadmap",
  );
  const [title, setTitle] = useState("PROJECT ICARUS: REBIRTH – DEVELOPMENT ROADMAP");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<RoadmapCard | null>(null);

  const openExternal = useCallback(
    async (url: string) => {
      if (session) {
        await session.openExternal(url);
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
    },
    [session],
  );

  const loadRoadmap = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const payload = await fetchRoadmap(refresh);
      setRoadmap(payload);
      setError(payload.stale ? "Showing the last good copy. Trello could not be refreshed, so this may be outdated." : null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to load the roadmap";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootApp() {
      try {
        const appConfig = await fetchConfig();
        if (cancelled) {
          return;
        }
        setTitle(appConfig.title);
        setBoardUrl(appConfig.boardUrl);

        if (isDiscordActivity()) {
          setBoot({ status: "loading", message: "Connecting to Discord…" });
          if (!appConfig.discordClientId) {
            throw new Error("DISCORD_CLIENT_ID is not configured on the server.");
          }
          const connected = await connectDiscord(appConfig.discordClientId);
          if (cancelled) {
            return;
          }
          setSession(connected);
          setLaunch(connected.launch);
        }

        setBoot({ status: "loading", message: "Loading the development roadmap…" });
        await loadRoadmap(false);
        if (!cancelled) {
          setBoot({ status: "ready" });
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : "Unable to start the Activity";
          setBoot({ status: "error", message });
        }
      }
    }

    void bootApp();
    return () => {
      cancelled = true;
    };
  }, [loadRoadmap]);

  useEffect(() => {
    if (boot.status !== "ready") {
      return;
    }
    const timer = window.setInterval(() => {
      void loadRoadmap(false);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [boot.status, loadRoadmap]);

  const listCount = roadmap?.lists.length ?? 0;
  const cardCount = useMemo(
    () => roadmap?.lists.reduce((sum, list) => sum + list.cards.length, 0) ?? 0,
    [roadmap],
  );

  if (boot.status === "loading") {
    return (
      <div className="shell centered">
        <div className="status-card">
          <p className="eyebrow">PROJECT ICARUS: REBIRTH</p>
          <h1>Development Roadmap</h1>
          <p>{boot.message}</p>
        </div>
      </div>
    );
  }

  if (boot.status === "error") {
    return (
      <div className="shell centered">
        <div className="status-card error">
          <p className="eyebrow">PROJECT ICARUS: REBIRTH</p>
          <h1>Could not open the Activity</h1>
          <p>{boot.message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <p className="eyebrow">PROJECT ICARUS: REBIRTH</p>
          <h1>{title.replace("PROJECT ICARUS: REBIRTH – ", "")}</h1>
          <p className="meta">
            {listCount} lists · {cardCount} cards
            {launch.inDiscord ? " · Discord Activity" : " · Browser preview"}
          </p>
        </div>
        <div className="actions">
          <div className="updated">
            <span>Last updated</span>
            <strong>{formatUpdated(roadmap?.fetchedAt ?? null)}</strong>
            {roadmap?.stale ? <em>Possibly outdated</em> : null}
            {loading ? <em>Refreshing…</em> : null}
          </div>
          <button type="button" onClick={() => void loadRoadmap(true)} disabled={loading}>
            Refresh
          </button>
          <button type="button" className="ghost" onClick={() => void openExternal(boardUrl)}>
            Open board
          </button>
        </div>
      </header>

      {error ? <div className="banner">{error}</div> : null}
      {!launch.inDiscord ? (
        <div className="banner subtle">
          Browser preview of the live board. Launch this app as a Discord Activity to use it inside Discord.
        </div>
      ) : null}

      <main className="board" aria-label="Trello roadmap lists">
        {(roadmap?.lists ?? []).map((list) => (
          <BoardList key={list.id} list={list} onOpen={setSelected} />
        ))}
      </main>

      {selected ? (
        <CardDialog
          card={selected}
          onClose={() => setSelected(null)}
          onOpenLink={(url) => void openExternal(url)}
        />
      ) : null}
    </div>
  );
}

function BoardList({ list, onOpen }: { list: RoadmapList; onOpen: (card: RoadmapCard) => void }) {
  return (
    <section className="list">
      <header className="list-header">
        <h2>{list.name}</h2>
        <span>{list.cards.length}</span>
      </header>
      <div className="list-cards">
        {list.cards.map((card) => (
          <button key={card.id} type="button" className="card" onClick={() => onOpen(card)}>
            {card.cover?.imageUrl ? (
              <img className="cover-image" src={card.cover.imageUrl} alt="" />
            ) : card.cover?.color ? (
              <div
                className="cover-color"
                style={{ background: COVER_COLORS[card.cover.color] ?? "#334155" }}
              />
            ) : null}
            {card.labels.length > 0 ? (
              <div className="labels">
                {card.labels.map((label) => (
                  <span
                    key={label.id}
                    className="label"
                    style={{ background: LABEL_COLORS[label.color ?? ""] ?? "#3d474f" }}
                    title={label.name || label.color || "Label"}
                  >
                    {label.name || label.color}
                  </span>
                ))}
              </div>
            ) : null}
            <p className="card-title">{card.name}</p>
            {card.due ? <span className={dueClass(card)}>{formatDue(card.due)}</span> : null}
          </button>
        ))}
      </div>
    </section>
  );
}

function CardDialog({
  card,
  onClose,
  onOpenLink,
}: {
  card: RoadmapCard;
  onClose: () => void;
  onOpenLink: (url: string) => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dialog-backdrop" onClick={onClose} role="presentation">
      <article
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-title"
        onClick={(event) => event.stopPropagation()}
      >
        {card.cover?.imageUrl ? (
          <img className="dialog-cover" src={card.cover.imageUrl} alt="" />
        ) : card.cover?.color ? (
          <div
            className="dialog-cover color"
            style={{ background: COVER_COLORS[card.cover.color] ?? "#334155" }}
          />
        ) : null}
        <div className="dialog-body">
          <header>
            <h2 id="card-title">{card.name}</h2>
            <button type="button" className="ghost" onClick={onClose}>
              Close
            </button>
          </header>
          {card.labels.length > 0 ? (
            <div className="labels">
              {card.labels.map((label) => (
                <span
                  key={label.id}
                  className="label"
                  style={{ background: LABEL_COLORS[label.color ?? ""] ?? "#3d474f" }}
                >
                  {label.name || label.color}
                </span>
              ))}
            </div>
          ) : null}
          {card.due ? <p className={dueClass(card)}>Due {formatDue(card.due)}</p> : null}
          <Markdown text={card.desc} onOpenLink={onOpenLink} />
          <button type="button" onClick={() => onOpenLink(card.shortUrl)}>
            Open original Trello card
          </button>
        </div>
      </article>
    </div>
  );
}
