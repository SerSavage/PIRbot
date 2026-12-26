export type TrelloLabel = {
  id: string;
  name: string;
  color: string | null;
};

export type RoadmapCover = {
  color: string | null;
  imageUrl: string | null;
  brightness: string | null;
  size: string | null;
};

export type RoadmapCard = {
  id: string;
  name: string;
  desc: string;
  pos: number;
  due: string | null;
  dueComplete: boolean;
  shortUrl: string;
  labels: TrelloLabel[];
  cover: RoadmapCover | null;
};

export type RoadmapList = {
  id: string;
  name: string;
  pos: number;
  cards: RoadmapCard[];
};

export type RoadmapPayload = {
  board: {
    id: string;
    name: string;
    shortLink: string;
    url: string;
    dateLastActivity: string | null;
  };
  lists: RoadmapList[];
  fetchedAt: string;
  stale: boolean;
  source: "live" | "cache";
};
