import type { LibraryItem, PickResult } from '../api/types';

/** What the grid shows: memes still loading, a failed request, or the answer. */
export type Load =
  | { state: 'loading' }
  | { state: 'error'; error: unknown }
  | { state: 'ready'; items: LibraryItem[] };

/** Both modes use the search ranking. Pick also explains the closest match. */
export type Mode = 'search' | 'pick';

export type Picked =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'error'; error: unknown }
  | { state: 'explaining'; result: PickResult }
  | { state: 'ready'; result: PickResult };
