// Phone-side storage. Every keystroke in a daily form is written here first, so
// nothing is lost if the network drops, the tab closes or the battery dies.
import { createStore, del, get, set } from 'idb-keyval';
import type { DraftData } from '../shared/types';

const store = createStore('arzu-v2', 'kv');

export interface LocalDraft {
  key: string;
  reportId: string | null;
  /** Server version this draft is based on (0 = report not created yet). */
  baseVersion: number;
  data: DraftData;
  /** true while the phone holds changes the server has not confirmed. */
  dirty: boolean;
  /** Idempotency key of the latest change; a retried save with it is never a conflict. */
  mutationId: string;
  updatedAt: string;
}

export const draftKey = (userId: string, dept: string, date: string) => `draft:${userId}:${dept}:${date}`;

export async function readLocal(key: string): Promise<LocalDraft | undefined> {
  try { return await get<LocalDraft>(key, store); } catch { return undefined; }
}
export async function writeLocal(draft: LocalDraft): Promise<void> {
  try { await set(draft.key, draft, store); } catch { /* storage unavailable (private mode): keep in memory */ }
}
export async function dropLocal(key: string): Promise<void> {
  try { await del(key, store); } catch { /* ignore */ }
}

/** Cached server answers for offline reading (catalog, last seen day view). */
export async function cacheGet<T>(key: string): Promise<T | undefined> {
  try { return await get<T>('cache:' + key, store); } catch { return undefined; }
}
export async function cacheSet(key: string, value: unknown): Promise<void> {
  try { await set('cache:' + key, value, store); } catch { /* ignore */ }
}

export const newMutationId = () => crypto.randomUUID();
export const newLineId = () => 'l' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
