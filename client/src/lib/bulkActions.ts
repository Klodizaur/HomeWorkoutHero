import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import { Video } from '../types/video';
import { notify } from './notify';
import { confirmDialog } from './confirm';

/** How long Undo stays on offer after a change to many videos. */
export const UNDO_MS = 8000;

/**
 * Star every picked video, or un-star them all when they're all starred
 * already. Undo flips back only the ones that changed.
 */
export async function bulkFavorite(videos: Video[], setVideos: Dispatch<SetStateAction<Video[]>>, t: TFunction) {
  const favorite = !videos.every(v => v.is_favorite);
  const apply = (changed: string[], value: boolean) => {
    const set = new Set(changed);
    setVideos(prev => prev.map(v => (set.has(v.id) ? { ...v, is_favorite: value } : v)));
  };
  const send = async (ids: string[], value: boolean): Promise<string[]> => {
    const res = await fetch('/api/library/videos/bulk-favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, favorite: value }),
    });
    if (!res.ok) throw new Error('favorite');
    return (await res.json()).changed || [];
  };
  try {
    const changed = await send(videos.map(v => v.id), favorite);
    apply(changed, favorite);
    notify(t(favorite ? 'library.bulk_fav_added' : 'library.bulk_fav_removed', { count: changed.length }), 'ok', {
      duration: UNDO_MS,
      action: changed.length ? {
        label: t('library.undo'),
        run: () => { send(changed, !favorite).then(back => apply(back, !favorite)).catch(() => notify(t('settings.failed_save'))); },
      } : undefined,
    });
  } catch {
    notify(t('settings.failed_save'));
  }
}

/**
 * Clean up the descriptions of these videos with AI.
 *
 * Unlike the per-video button in the editor this writes straight to the
 * library — a hundred descriptions can't be reviewed one at a time — so it
 * asks first and says exactly how many videos it will rewrite. Progress is
 * reported by the panel mounted at the app root, which survives navigating
 * away. Tags are never touched.
 */
export async function cleanDescriptions(videos: Video[], label: string, t: TFunction, scope: 'album' | 'selection' = 'album') {
  const sel = scope === 'selection' ? '_sel' : '';
  const withDescriptions = videos.filter(v => (v.description || '').trim());
  if (withDescriptions.length === 0) {
    notify(t(scope === 'selection' ? 'ai.cleanup_none_sel' : 'ai.cleanup_none'), 'ok');
    return;
  }
  // Translating is a bigger commitment than tidying — it replaces the
  // creator's own words rather than trimming around them — so the warning
  // says which one is about to happen.
  let language = '';
  try {
    const cfg = await (await fetch('/api/ai/settings')).json();
    language = cfg?.descriptionLanguage || '';
  } catch {
    // Settings unreadable; warn about the tidy-only case, which is the default.
  }
  const message = language
    ? t(`ai.cleanup_confirm_translate${sel}`, { count: withDescriptions.length, language: language === 'pl' ? 'Polski' : 'English' })
    : t(`ai.cleanup_confirm${sel}`, { count: withDescriptions.length });
  const ok = await confirmDialog({ title: t('ai.cleanup_album'), message, confirmLabel: t('ai.clean_btn') });
  if (!ok) return;

  try {
    const res = await fetch('/api/ai/clean-descriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoIds: withDescriptions.map(v => v.id), label }),
    });
    const data = await res.json();
    if (!res.ok) notify(data?.error || t('ai.error_generic'));
  } catch {
    notify(t('ai.error_unreachable'));
  }
}
