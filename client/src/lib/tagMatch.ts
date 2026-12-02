/** Case, accents and "_"/"-" don't matter when matching what's typed: "joga" finds "Yoga", "yoga" finds "yoga_block". */
export function foldTag(text: string): string {
  return text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s_-]+/g, ' ').trim();
}

/**
 * The tags of one kind that match what's typed, best first: the exact name,
 * then a name that starts with it, then one with a word that does, then any
 * that contains it. Matches the shown name and the stored one, so "yoga"
 * finds "Kostka do jogi" (stored as yoga_block) in Polish too.
 */
export function matchTags(typed: string, items: { value: string; label: string }[], limit = 6): { value: string; label: string }[] {
  const q = foldTag(typed);
  if (!q) return [];
  const score = (item: { value: string; label: string }) => {
    const label = foldTag(item.label);
    const value = foldTag(item.value);
    if (label === q || value === q) return 0;
    if (label.startsWith(q) || value.startsWith(q)) return 1;
    if (` ${label} ${value}`.includes(` ${q}`)) return 2;
    return label.includes(q) || value.includes(q) ? 3 : -1;
  };
  return items
    .map(item => ({ item, s: score(item) }))
    .filter(x => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.item.label.localeCompare(b.item.label))
    .slice(0, limit)
    .map(x => x.item);
}
