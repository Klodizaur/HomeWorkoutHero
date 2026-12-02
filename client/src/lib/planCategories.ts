/**
 * Your own plan categories ("Christmas", "Kids"): the ones you added and the
 * ones your plans use. One shared copy, loaded once and refreshed after any
 * change, so the builder and Settings always agree.
 */
import { useEffect, useState } from 'react';

export interface CustomCategory { name: string; plans: number }

let list: CustomCategory[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(fn => fn());

export function loadCategories(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = fetch('/api/categories')
    .then(r => (r.ok ? r.json() : { custom: [] }))
    .then(data => { list = Array.isArray(data.custom) ? data.custom : []; changed(); })
    .catch(() => { list = list ?? []; });
  return loading;
}

export function useCategories(): CustomCategory[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump(n => n + 1);
    listeners.add(fn);
    void loadCategories(true);
    return () => { listeners.delete(fn); };
  }, []);
  return list ?? [];
}

const send = async (method: string, body: object): Promise<any> => {
  const res = await fetch('/api/categories', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (res.ok && Array.isArray(data?.custom)) { list = data.custom; changed(); }
  return res.ok ? data : null;
};

export const addCategory = (name: string) => send('POST', { name });
export const renameCategory = (from: string, to: string) => send('PUT', { from, to });
export const removeCategory = (name: string) => send('DELETE', { name });
