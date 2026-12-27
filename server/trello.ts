import { TRELLO_BOARD_SHORT_URL, config, trelloAuthConfigured } from "./config.js";
import { log } from "./log.js";
import { stripCredentialParams, toClientMediaPath } from "./urls.js";
import type { RoadmapCard, RoadmapCover, RoadmapList, RoadmapPayload, TrelloLabel } from "./types.js";

type TrelloList = {
  id: string;
  name: string;
  closed?: boolean;
  pos: number;
};

type TrelloPreview = {
  url?: string;
  width?: number;
  height?: number;
};

type TrelloAttachment = {
  id: string;
  url?: string;
  mimeType?: string;
  previews?: TrelloPreview[];
};

type TrelloCover = {
  color?: string | null;
  idAttachment?: string | null;
  brightness?: string | null;
  size?: string | null;
  scaled?: TrelloPreview[];
};

type TrelloCard = {
  id: string;
  name: string;
  desc?: string;
  idList: string;
  pos: number;
  due?: string | null;
  dueComplete?: boolean;
  closed?: boolean;
  shortUrl?: string;
  url?: string;
  labels?: Array<{ id: string; name?: string; color?: string | null }>;
  cover?: TrelloCover | null;
  attachments?: TrelloAttachment[];
};

type TrelloBoard = {
  id: string;
  name: string;
  shortLink: string;
  shortUrl?: string;
  url?: string;
  dateLastActivity?: string;
  lists?: TrelloList[];
  cards?: TrelloCard[];
};

function trelloUrl(authenticated: boolean): string {
  const params = new URLSearchParams({
    fields: "id,name,url,shortUrl,shortLink,closed,dateLastActivity",
    lists: "open",
    list_fields: "id,name,closed,pos",
    cards: "visible",
    card_fields:
      "id,name,desc,idList,pos,due,dueComplete,closed,shortUrl,url,labels,cover,idAttachmentCover",
    card_attachments: "true",
    card_attachment_fields: "id,name,url,previews,mimeType",
  });

  if (authenticated) {
    params.set("key", config.trelloApiKey);
    params.set("token", config.trelloApiToken);
  }

  return `https://api.trello.com/1/boards/${encodeURIComponent(config.trelloBoardId)}?${params.toString()}`;
}

function pickCoverImage(card: TrelloCard): string | null {
  const cover = card.cover;
  if (cover?.scaled && cover.scaled.length > 0) {
    const ranked = [...cover.scaled].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    const chosen =
      ranked.find((preview) => (preview.width ?? 0) >= 480) ?? ranked[ranked.length - 1];
    if (chosen?.url) {
      return chosen.url;
    }
  }

  const attachmentId = cover?.idAttachment;
  if (attachmentId && card.attachments) {
    const attachment = card.attachments.find((item) => item.id === attachmentId);
    if (attachment?.previews && attachment.previews.length > 0) {
      const ranked = [...attachment.previews].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
      const chosen =
        ranked.find((preview) => (preview.width ?? 0) >= 480) ?? ranked[ranked.length - 1];
      if (chosen?.url) {
        return chosen.url;
      }
    }
    if (attachment?.url && (attachment.mimeType ?? "").startsWith("image/")) {
      return attachment.url;
    }
  }

  return null;
}

function mapCover(card: TrelloCard): RoadmapCover | null {
  const cover = card.cover;
  const imageUrl = toClientMediaPath(pickCoverImage(card));
  if (!cover && !imageUrl) {
    return null;
  }
  if (!cover?.color && !imageUrl) {
    return null;
  }
  return {
    color: cover?.color ?? null,
    imageUrl,
    brightness: cover?.brightness ?? null,
    size: cover?.size ?? null,
  };
}

function mapLabels(card: TrelloCard): TrelloLabel[] {
  return (card.labels ?? []).map((label) => ({
    id: label.id,
    name: label.name ?? "",
    color: label.color ?? null,
  }));
}

function mapCard(card: TrelloCard): RoadmapCard {
  const shortUrl =
    stripCredentialParams(card.shortUrl) ||
    stripCredentialParams(card.url) ||
    `https://trello.com/c/${card.id}`;

  return {
    id: card.id,
    name: card.name,
    desc: card.desc ?? "",
    pos: card.pos,
    due: card.due ?? null,
    dueComplete: Boolean(card.dueComplete),
    shortUrl,
    labels: mapLabels(card),
    cover: mapCover(card),
  };
}

function mapBoard(board: TrelloBoard): Omit<RoadmapPayload, "fetchedAt" | "stale" | "source"> {
  if (board.shortLink !== config.trelloBoardId) {
    throw new Error("Trello returned a board that does not match the configured board");
  }

  const lists = (board.lists ?? [])
    .filter((list) => !list.closed)
    .sort((a, b) => a.pos - b.pos);

  const cards = (board.cards ?? []).filter((card) => !card.closed);
  const cardsByList = new Map<string, RoadmapCard[]>();
  for (const card of cards) {
    const mapped = mapCard(card);
    const bucket = cardsByList.get(card.idList) ?? [];
    bucket.push(mapped);
    cardsByList.set(card.idList, bucket);
  }

  const mappedLists: RoadmapList[] = lists.map((list) => ({
    id: list.id,
    name: list.name,
    pos: list.pos,
    cards: (cardsByList.get(list.id) ?? []).sort((a, b) => a.pos - b.pos),
  }));

  return {
    board: {
      id: board.id,
      name: board.name,
      shortLink: board.shortLink,
      url:
        stripCredentialParams(board.shortUrl) ||
        stripCredentialParams(board.url) ||
        TRELLO_BOARD_SHORT_URL,
      dateLastActivity: board.dateLastActivity ?? null,
    },
    lists: mappedLists,
  };
}

export async function fetchRoadmapFromTrello(): Promise<
  Omit<RoadmapPayload, "fetchedAt" | "stale" | "source">
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.trelloTimeoutMs);

  try {
    const authenticated = trelloAuthConfigured();
    let response = await fetch(trelloUrl(authenticated), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (authenticated && (response.status === 401 || response.status === 403)) {
      log.warn("trello_auth_rejected_falling_back_to_public_board", { status: response.status });
      response = await fetch(trelloUrl(false), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    }

    if (!response.ok) {
      throw new Error(`Trello responded with HTTP ${response.status}`);
    }

    const board = (await response.json()) as TrelloBoard;
    return mapBoard(board);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Trello error";
    log.warn("trello_fetch_failed", { reason: message, authenticated: trelloAuthConfigured() });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
