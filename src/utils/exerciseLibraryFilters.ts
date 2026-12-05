import type { ExerciseLibraryEntry, MovementCategory } from '../models';
import { exerciseNameKey } from './exerciseNameFormat';

/**
 * Exercise Library filters (Correction Sprint 4). Equipment first, right
 * after ALL, then the movement categories in their existing order:
 *
 *   ALL · 1KB · 2KB · BALLISTIC · GRIND · CARRY · COMBO
 *
 * 1KB / 2KB read each entry's explicit `kettlebells` metadata. A movement
 * done either way ([1, 2]) appears under both — it IS suitable for one
 * bell and for two; a bodyweight movement ([]) appears under neither,
 * only under ALL and its category. Every filter returns each entry at
 * most once, and the search query applies on top of any filter.
 */
export type LibraryFilter = 'All' | '1KB' | '2KB' | MovementCategory;

export const LIBRARY_FILTERS: readonly LibraryFilter[] = ['All', '1KB', '2KB', 'Ballistic', 'Grind', 'Carry', 'Combo'];

export function matchesLibraryFilter(entry: Pick<ExerciseLibraryEntry, 'category' | 'kettlebells'>, filter: LibraryFilter): boolean {
  switch (filter) {
    case 'All':
      return true;
    case '1KB':
      return (entry.kettlebells ?? []).includes(1);
    case '2KB':
      return (entry.kettlebells ?? []).includes(2);
    default:
      return entry.category === filter;
  }
}

/** Entries matching the filter and the search text, alphabetical, no duplicates. */
export function filterLibrary<T extends ExerciseLibraryEntry>(entries: readonly T[], filter: LibraryFilter, query: string): T[] {
  // The query is formatted like the names are, so "snatch / press" still finds "Snatch → Press".
  const normalizedQuery = query.trim() ? exerciseNameKey(query) : '';
  const seen = new Set<string>();
  return entries
    .filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    })
    .filter((entry) => matchesLibraryFilter(entry, filter))
    .filter((entry) => !normalizedQuery || exerciseNameKey(entry.name).includes(normalizedQuery))
    .sort((a, b) => a.name.localeCompare(b.name));
}
