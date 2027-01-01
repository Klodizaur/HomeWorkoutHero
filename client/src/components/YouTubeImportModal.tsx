import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CircleCheck, ClipboardPaste, Download, Link as LinkIcon, Loader, LockOpen, Plus, Search, Tags, Wifi } from 'lucide-react';
import { ImportResult } from '../lib/externalImport';
import { notify } from '../lib/notify';
import { profileStore } from '../lib/profileStorage';
import { FolderChoice, GENERAL_FOLDER, isValidChoice, looksLikeLink, readYoutubeLink, YoutubeResult } from '../lib/youtubeFolders';
import { FolderPicker } from './library/FolderPicker';
import YouTubeGlyph from './icons/YouTubeGlyph';
import YouTubeResults from './YouTubeResults';
import Modal, { CloseButton } from './modal/Modal';
import '../styles/youtube-import.css';

type Props = {
  onClose: () => void;
  /** Called with the videos once they're in the library. */
  onImported: (result: ImportResult) => void;
};

type Stage = 'reading' | 'pictures' | 'saving';
interface Progress { stage: Stage; done: number; total: number; title: string | null }
const STAGES: Stage[] = ['reading', 'pictures', 'saving'];
const TITLES_KEY = 'ytImportTitles';
type TitleChoice = 'original' | 'en' | 'pl';
const TITLE_CHOICES: TitleChoice[] = ['original', 'en', 'pl'];

/**
 * Adding from YouTube, shared by the Library page and the plan builder so both
 * entry points behave identically: a playlist becomes an album, a single video
 * goes in a folder you pick. The one box takes a link, or words to search
 * YouTube for, and then any number of the videos found. While it runs, it shows what the
 * server is actually doing (reading the playlist, saving each video's
 * picture, adding them to the library), asked for every moment.
 */
export default function YouTubeImportModal({ onClose, onImported }: Props) {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [slow, setSlow] = useState(false);
  // Video titles as their creators wrote them, or YouTube's translation into
  // English or Polish (whatever the app's own language). Remembered.
  const [titles, setTitlesState] = useState<TitleChoice>(() => {
    try { const saved = profileStore.get(TITLES_KEY); return saved === 'en' || saved === 'pl' ? saved : 'original'; } catch { return 'original'; }
  });
  const setTitles = (next: TitleChoice) => {
    setTitlesState(next);
    try { profileStore.set(TITLES_KEY, next); } catch { /* memory only */ }
  };
  const link = readYoutubeLink(url);
  const ok = link.video || link.playlist;
  // A video opened from a playlist has both in its link: ask which.
  const both = link.video && link.playlist;
  const [justVideo, setJustVideo] = useState(false);
  const single = link.video && (!link.playlist || justVideo);
  const [folder, setFolder] = useState<FolderChoice>({ id: GENERAL_FOLDER });
  // Not a link: words to search for, and what they found (for those words, until they change and are searched again).
  const words = looksLikeLink(url) ? '' : url.trim();
  const [found, setFound] = useState<{ words: string; results: YoutubeResult[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null);
  const search = useRef<AbortController | null>(null);
  useEffect(() => () => search.current?.abort(), []);
  const results = words ? found?.results ?? null : null;
  const ready = words ? picked.size > 0 && isValidChoice(folder) : ok && (!single || isValidChoice(folder));
  const canPaste = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText);
  const input = useRef<HTMLInputElement>(null);

  // While importing: ask how it's going, and after a while say that long ones take time.
  useEffect(() => {
    if (!loading || adding) return;
    let live = true;
    const poll = async () => {
      try {
        const data = await (await fetch('/api/external/import/progress')).json();
        if (live && data?.progress) setProgress(data.progress);
      } catch { /* the next tick tries again */ }
    };
    poll();
    const timer = window.setInterval(poll, 600);
    const slowTimer = window.setTimeout(() => setSlow(true), 20000);
    return () => { live = false; window.clearInterval(timer); window.clearTimeout(slowTimer); };
  }, [loading, adding]);

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) { setUrl(text); setError(''); }
    } catch { /* not allowed: typing still works */ }
    input.current?.focus();
  };

  const titleParams: Record<string, string> = titles === 'original' ? { titles: 'original' } : { titles: 'translated', lang: titles };

  const runSearch = async () => {
    if (words.length < 2 || loading) return;
    search.current?.abort();
    const mine = new AbortController();
    search.current = mine;
    setSearching(true);
    setError('');
    try {
      const res = await fetch(`/api/external/search?${new URLSearchParams({ q: words, ...titleParams })}`, { signal: mine.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.code);
      setFound({ words, results: data.videos });
      setPicked(new Set());
    } catch (err) {
      if (mine.signal.aborted) return;
      setError(t((err as Error).message === 'unavailable' ? 'import.error_unavailable' : 'import.error_search'));
    }
    if (search.current === mine) setSearching(false);
  };

  const toggle = (id: string) => setPicked(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  /** Add the ticked videos one after another. Any YouTube won't give up are left out, and said so. */
  const addPicked = async () => {
    const chosen = (results ?? []).filter(v => picked.has(v.externalId));
    if (!ready || loading || chosen.length === 0) return;
    setLoading(true);
    setError('');
    const added: ImportResult[] = [];
    for (const [i, video] of chosen.entries()) {
      setAdding({ done: i, total: chosen.length });
      try {
        const res = await fetch('/api/external/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: video.url, single: true, folder, ...titleParams }),
        });
        if (res.ok) added.push(await res.json());
      } catch { /* counted below */ }
    }
    setLoading(false);
    setAdding(null);
    const failed = chosen.length - added.length;
    if (added.length === 0) { setError(t('import.error_failed_picked')); return; }
    if (failed > 0) notify(t('import.some_failed', { count: failed }));
    // Where they went: videos already in an album of their own stay there unless a folder was picked.
    const went = added.find(r => !r.alreadyHere) ?? added[0];
    onImported({ ...went, videos: added.flatMap(r => r.videos), totalCount: added.length, importedCount: added.filter(r => !r.alreadyHere).length });
  };

  const submit = async () => {
    const trimmed = url.trim();
    if (words) return addPicked();
    if (!ready || loading) return;

    setLoading(true);
    setProgress({ stage: 'reading', done: 0, total: 0, title: null });
    setSlow(false);
    setError('');
    try {
      const res = await fetch('/api/external/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed, ...(single ? { single: true, folder } : {}), ...titleParams })
      });
      const data = await res.json();

      if (!res.ok) {
        // The server sends a stable `code`; fall back to its raw message only
        // when this client has no translation for that code.
        const key = `import.error_${data?.code || 'failed'}`;
        const translated = t(single ? [`${key}_video`, key] : key);
        setError(translated === key ? (data?.error || t('import.error_failed')) : translated);
        return;
      }

      onImported(data as ImportResult);
    } catch {
      setError(t('import.error_failed'));
    } finally {
      setLoading(false);
      setProgress(null);
    }
  };

  const stageIndex = progress ? STAGES.indexOf(progress.stage) : 0;
  const fraction = progress?.stage === 'pictures' && progress.total > 0 ? progress.done / progress.total
    : progress?.stage === 'saving' ? 1 : null;

  return (
    <Modal width={560} onClose={onClose} busy={loading} label={t('import.title')}>
      <div className="md-head yti-head">
        <div className="yti-icon"><YouTubeGlyph size={24} knockout="var(--t-tint)" /></div>
        <div className="md-head-text">
          <h2 className="md-title">{t('import.title')}</h2>
          <div className="md-sub">{t('import.intro')}</div>
        </div>
        <CloseButton onClick={onClose} disabled={loading} />
      </div>

      <div className="md-body yti-body">
        {adding ? (
          <div className="yti-run" aria-live="polite">
            <div className="yti-ring" style={{ ['--p' as string]: (adding.done + 0.5) / adding.total }}>
              <svg viewBox="0 0 64 64" aria-hidden>
                <circle className="yti-ring-track" cx="32" cy="32" r="28" />
                <circle className="yti-ring-fill" cx="32" cy="32" r="28" pathLength={100} />
              </svg>
              <span className="yti-ring-glyph"><YouTubeGlyph size={26} knockout="var(--t-surface)" /></span>
            </div>
            <div className="yti-run-title">{t('import.stage_saving')}</div>
            <div className="yti-run-detail">{t('import.detail_pictures', { done: adding.done + 1, total: adding.total })}</div>
          </div>
        ) : loading && progress ? (
          <div className="yti-run" aria-live="polite">
            <div className={`yti-ring${fraction === null ? ' is-spinning' : ''}`} style={{ ['--p' as string]: fraction ?? 0.25 }}>
              <svg viewBox="0 0 64 64" aria-hidden>
                <circle className="yti-ring-track" cx="32" cy="32" r="28" />
                <circle className="yti-ring-fill" cx="32" cy="32" r="28" pathLength={100} />
              </svg>
              <span className="yti-ring-glyph"><YouTubeGlyph size={26} knockout="var(--t-surface)" /></span>
            </div>
            <div key={progress.stage} className="yti-run-title">{t(single ? [`import.stage_${progress.stage}_video`, `import.stage_${progress.stage}`] : `import.stage_${progress.stage}`)}</div>
            <div className="yti-run-detail">
              {progress.stage === 'reading' && t(single ? 'import.detail_reading_video' : 'import.detail_reading')}
              {progress.stage === 'pictures' && (
                <>
                  {progress.title && <span className="yti-run-name">“{progress.title}”</span>}
                  {t('import.detail_pictures', { done: progress.done, total: progress.total })}
                </>
              )}
              {progress.stage === 'saving' && t('import.detail_saving', { count: progress.total })}
            </div>
            <ol className="yti-steps">
              {STAGES.map((s, i) => (
                <li key={s} className={i < stageIndex ? 'is-done' : i === stageIndex ? 'is-on' : ''}>
                  <span className="yti-step-mark">{i < stageIndex ? <Check size={13} strokeWidth={3} /> : i + 1}</span>
                  {t(`import.step_${s}`)}
                </li>
              ))}
            </ol>
            {slow && <p className="yti-slow">{t('import.slow_note')}</p>}
          </div>
        ) : (
          <>
            <div className="yti-field-wrap">
              <label className={`md-field yti-field${ok ? ' is-ok' : ''}`}>
                {words ? <Search size={17} /> : <LinkIcon size={17} />}
                <input
                  ref={input}
                  value={url}
                  onChange={e => { setUrl(e.target.value); setError(''); }}
                  onKeyDown={e => { if (e.key === 'Enter') void (words ? runSearch() : submit()); }}
                  placeholder={t('import.search_or_link')}
                  aria-label={t('import.search_or_link')}
                  autoFocus
                />
                {ok ? <CircleCheck size={18} className="is-ok-icon" /> : words ? (
                  <button type="button" className="yti-paste yti-search" onClick={() => void runSearch()} disabled={searching || words.length < 2}>
                    {searching ? <Loader size={15} className="yti-spin" /> : <Search size={15} />}{t('import.search')}
                  </button>
                ) : canPaste && (
                  <button type="button" className="yti-paste" onClick={paste}>
                    <ClipboardPaste size={15} />{t('import.paste')}
                  </button>
                )}
              </label>
              <div className={`yti-hint${ok ? ' is-ok' : ''}`}>
                {searching ? t('import.searching')
                  : words ? (results === null ? t('import.hint_search') : results.length === 0 ? t('import.nothing_found', { words: found!.words }) : t('import.hint_results'))
                  : both ? t('import.hint_both') : single ? t('import.hint_ok_video') : ok ? t('import.hint_ok')
                  : url.trim() ? t('import.error_unsupported_url') : t('import.hint_empty')}
              </div>
              {both && (
                <div className="rx-seg" role="group" aria-label={t('import.hint_both')}>
                  <button type="button" className={!justVideo ? 'is-on' : ''} aria-pressed={!justVideo} onClick={() => setJustVideo(false)}>{t('import.whole_playlist')}</button>
                  <button type="button" className={justVideo ? 'is-on' : ''} aria-pressed={justVideo} onClick={() => setJustVideo(true)}>{t('import.just_video')}</button>
                </div>
              )}
            </div>

            {results && results.length > 0 && <YouTubeResults results={results} picked={picked} onToggle={toggle} />}

            {single && (
              <div className="yti-titles">
                <span className="yti-titles-label">{t('import.folder_label')}</span>
                <FolderPicker value={folder} onChange={setFolder} onSubmit={() => void submit()} />
              </div>
            )}

            {!results?.length && <div className="yti-titles">
              <div className="yti-titles-head">
                <span className="yti-titles-label">{t('import.titles_label')}</span>
                <div className="rx-seg" role="group" aria-label={t('import.titles_label')}>
                  {TITLE_CHOICES.map(choice => (
                    <button key={choice} type="button" className={titles === choice ? 'is-on' : ''} aria-pressed={titles === choice} onClick={() => setTitles(choice)}>
                      {t(choice === 'original' ? 'import.titles_original' : `import.titles_in_${choice}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="yti-titles-hint">{titles === 'original' ? t('import.titles_original_hint') : t(`import.titles_translated_hint_${titles}`)}</div>
            </div>}

            {/* The single most common failure is pointing this at a private
                playlist, which YouTube refuses with a bare 403. Say so up front
                rather than only in the error message. */}
            {!single && !results?.length && <ul className="yti-facts">
              <li><span className="yti-fact-icon"><LockOpen size={16} /></span><span><b>{t('import.fact_public_title')}</b>{t('import.fact_public')}</span></li>
              <li><span className="yti-fact-icon"><Wifi size={16} /></span><span><b>{t('import.fact_stream_title')}</b>{t('import.fact_stream')}</span></li>
              <li><span className="yti-fact-icon"><Tags size={16} /></span><span><b>{t('import.fact_tags_title')}</b>{t('import.fact_tags')}</span></li>
            </ul>}

            {error && <div className="md-error" role="alert">{error}</div>}
          </>
        )}
      </div>

      {/* Kept in view under the results, however long the list. */}
      {results && picked.size > 0 && !loading && (
        <div className="yts-dest">
          <span className="yti-titles-label">{t('import.folder_label')}</span>
          <FolderPicker value={folder} onChange={setFolder} onSubmit={() => void addPicked()} />
        </div>
      )}

      <div className="md-foot">
        <button type="button" className="md-btn" onClick={onClose} disabled={loading}>{t('import.cancel')}</button>
        <button type="button" className="md-btn md-btn--primary" onClick={submit} disabled={loading || !ready}>
          {words ? <Plus size={16} /> : <Download size={16} />}
          {loading ? t('import.loading') : words ? t('import.confirm_videos', { count: Math.max(picked.size, 1) }) : t(single ? 'import.confirm_video' : 'import.confirm')}
        </button>
      </div>
    </Modal>
  );
}
