import { useCallback, useEffect, useState } from 'react';

/**
 * Picking several videos at once, like Jellyfin: tick one to start, then each
 * tap ticks or unticks. Escape or Cancel leaves; leaving the page forgets it.
 */
export function useSelection() {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [on, setOn] = useState(false);
  const selecting = on || ids.size > 0;

  const toggle = useCallback((id: string) => {
    setOn(true);
    setIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }, []);
  const selectAll = useCallback((all: string[]) => { setOn(true); setIds(new Set(all)); }, []);
  const clear = useCallback(() => setIds(new Set()), []);
  const exit = useCallback(() => { setIds(new Set()); setOn(false); }, []);
  const start = useCallback(() => setOn(true), []);
  /** Replace the picked set at once (the drag box). */
  const set = useCallback((next: Set<string>) => { setOn(true); setIds(next); }, []);

  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.md-overlay')) exit(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, exit]);

  return { ids, selecting, has: (id: string) => ids.has(id), toggle, selectAll, clear, exit, start, set };
}
