// Simple in-memory draft store passed across screens via expo-router params is
// too heavy with base64; use a module-scope singleton.

export type MediaItem = {
  id: string;
  uri: string;
  base64?: string; // small thumbnail base64 (no data: prefix)
  lat?: number;
  lng?: number;
  timestamp?: number; // epoch seconds
  type: "photo" | "video";
  width?: number;
  height?: number;
};

export type ClusterPreview = {
  id: string;
  lat?: number;
  lng?: number;
  placeName: string;
  itemIds: string[];
  bestIds: string[];
  startTs?: number;
  endTs?: number;
};

type Draft = {
  items: MediaItem[];
  clusters: ClusterPreview[];
};

let draft: Draft = { items: [], clusters: [] };

export const memoryDraft = {
  set(d: Partial<Draft>) {
    draft = { ...draft, ...d };
  },
  get(): Draft {
    return draft;
  },
  reset() {
    draft = { items: [], clusters: [] };
  },
  itemById(id: string): MediaItem | undefined {
    return draft.items.find((i) => i.id === id);
  },
};
