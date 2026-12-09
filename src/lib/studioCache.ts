import {
  collection,
  getDocs,
  getDocsFromCache,
  limit,
  query,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  WORKSPACE_ID,
  type CanvasEdge,
  type CanvasElement,
  type GameDesignDoc,
  type NotebookPage,
  type WorkItem,
} from '../types/studio';

export interface CachedCanvasData {
  elements: CanvasElement[];
  edges: CanvasEdge[];
  updatedAt: number;
}

const canvasDataCache = new Map<string, CachedCanvasData>();
const inflightCanvasPrefetch = new Map<string, Promise<CachedCanvasData | null>>();

let cachedGameDocs: GameDesignDoc[] | null = null;
let cachedWorkItems: WorkItem[] | null = null;
let cachedNotebookPages: NotebookPage[] | null = null;

export function getCachedCanvasData(canvasId: string | null): CachedCanvasData | null {
  if (!canvasId) return null;
  return canvasDataCache.get(canvasId) || null;
}

export function setCachedCanvasElements(canvasId: string, elements: CanvasElement[]): void {
  const prev = canvasDataCache.get(canvasId);
  canvasDataCache.set(canvasId, {
    elements,
    edges: prev?.edges || [],
    updatedAt: Date.now(),
  });
}

export function setCachedCanvasEdges(canvasId: string, edges: CanvasEdge[]): void {
  const prev = canvasDataCache.get(canvasId);
  canvasDataCache.set(canvasId, {
    elements: prev?.elements || [],
    edges,
    updatedAt: Date.now(),
  });
}

export function setCachedCanvasData(
  canvasId: string,
  elements: CanvasElement[],
  edges: CanvasEdge[]
): void {
  canvasDataCache.set(canvasId, {
    elements,
    edges,
    updatedAt: Date.now(),
  });
}

/**
 * Prefetch a canvas's elements & edges into memory (cache-first via IndexedDB, then server).
 * Deduplicates concurrent requests so hovering rapidly costs zero extra reads.
 */
export function prefetchCanvasData(canvasId: string): Promise<CachedCanvasData | null> {
  if (!canvasId) return Promise.resolve(null);
  const existing = canvasDataCache.get(canvasId);
  if (existing && Date.now() - existing.updatedAt < 60_000) {
    return Promise.resolve(existing);
  }
  const inflight = inflightCanvasPrefetch.get(canvasId);
  if (inflight) return inflight;

  const task = (async (): Promise<CachedCanvasData | null> => {
    const elQ = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'elements'),
      limit(250)
    );
    const edQ = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'edges'),
      limit(250)
    );
    try {
      // Try IndexedDB cache first for instantaneous hydration
      const [elsCache, edsCache] = await Promise.all([
        getDocsFromCache(elQ).catch(() => null),
        getDocsFromCache(edQ).catch(() => null),
      ]);
      if (elsCache && edsCache && (elsCache.size > 0 || edsCache.size > 0)) {
        const fromCache: CachedCanvasData = {
          elements: elsCache.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CanvasElement, 'id'>),
          })),
          edges: edsCache.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CanvasEdge, 'id'>),
          })),
          updatedAt: Date.now(),
        };
        canvasDataCache.set(canvasId, fromCache);
        return fromCache;
      }

      const [elsSnap, edsSnap] = await Promise.all([getDocs(elQ), getDocs(edQ)]);
      const fresh: CachedCanvasData = {
        elements: elsSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CanvasElement, 'id'>),
        })),
        edges: edsSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CanvasEdge, 'id'>),
        })),
        updatedAt: Date.now(),
      };
      canvasDataCache.set(canvasId, fresh);
      return fresh;
    } catch {
      return null;
    } finally {
      inflightCanvasPrefetch.delete(canvasId);
    }
  })();

  inflightCanvasPrefetch.set(canvasId, task);
  return task;
}

export function getCachedGameDocs(): GameDesignDoc[] {
  return cachedGameDocs ?? [];
}
export function setCachedGameDocs(docs: GameDesignDoc[]): void {
  cachedGameDocs = docs;
}

export function getCachedWorkItems(): WorkItem[] {
  return cachedWorkItems ?? [];
}
export function setCachedWorkItems(items: WorkItem[]): void {
  cachedWorkItems = items;
}

export function getCachedNotebookPages(): NotebookPage[] {
  return cachedNotebookPages ?? [];
}
export function setCachedNotebookPages(pages: NotebookPage[]): void {
  cachedNotebookPages = pages;
}

export function clearStudioCache(): void {
  canvasDataCache.clear();
  inflightCanvasPrefetch.clear();
  cachedGameDocs = null;
  cachedWorkItems = null;
  cachedNotebookPages = null;
}
