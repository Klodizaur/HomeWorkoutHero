import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CircleCheck, ClipboardPaste, Download, Link as LinkIcon, LockOpen, Tags, Wifi } from 'lucide-react';
import { ImportResult } from '../lib/externalImport';
import { profileStore } from '../lib/profileStorage';
import YouTubeGlyph from './icons/YouTubeGlyph';
import Modal, { CloseButton } from './modal/Modal';
import '../styles/youtube-import.css';

type Props = {
  onClose: () => void;
  /** Called with the imported videos once the playlist has been read. */
  onImported: (result: ImportResult) => void;
};

/** A playlist link always carries `list=`; until it does there is nothing to import. */
const looksLikePlaylist = (url: string) => /[?&]list=/.test(url);
/** A link to one video, without its playlist: the commonest mix-up. */
const looksLikeVideo = (url: string) => /youtube\.com\/watch\?|youtu\.be\/|youtube\.com\/shorts\//.test(url) && !looksLikePlaylist(url);

type Stage = 'reading' | 'pictures' | 'saving';
interface Progress { stage: Stage; done: number; total: number; title: string | null }
const STAGES: Stage[] = ['reading', 'pictures', 'saving'];
const TITLES_KEY = 'ytImportTitles';
type TitleChoice = 'original' | 'en' | 'pl';
const TITLE_CHOICES: TitleChoice[] = ['original', 'en', 'pl'];

/**
 * Playlist import dialog, shared by the Library page and the plan builder so
 * both entry points behave identically. While it runs, it shows what the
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
  const ok = looksLikePlaylist(url);
  const videoOnly = looksLikeVideo(url.trim());
  const canPaste = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText);
  const input = useRef<HTMLInputElement>(null);

  // While importing: ask how it's going, and after a while say that long ones take time.
  useEffect(() => {
    if (!loading) return;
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
  }, [loading]);

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) { setUrl(text); setError(''); }
    } catch { /* not allowed: typing still works */ }
    input.current?.focus();
  };

  const submit = async () => {
    const trimmed = url.trim();
    if (!ok || loading) return;

    setLoading(true);
    setProgress({ stage: 'reading', done: 0, total: 0, title: null });
    setSlow(false);
    setError('');
    try {
      const res = await fetch('/api/external/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed, ...(titles === 'original' ? { titles: 'original' } : { titles: 'translated', lang: titles }) })
      });
      const data = await res.json();

      if (!res.ok) {
        // The server sends a stable `code`; fall back to its raw message only
        // when this client has no translation for that code.
        const key = `import.error_${data?.code || 'failed'}`;
        const translated = t(key);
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
        {loading && progress ? (
          <div className="yti-run" aria-live="polite">
            <div className={`yti-ring${fraction === null ? ' is-spinning' : ''}`} style={{ ['--p' as string]: fraction ?? 0.25 }}>
              <svg viewBox="0 0 64 64" aria-hidden>
                <circle className="yti-ring-track" cx="32" cy="32" r="28" />
                <circle className="yti-ring-fill" cx="32" cy="32" r="28" pathLength={100} />
              </svg>
              <span className="yti-ring-glyph"><YouTubeGlyph size={26} knockout="var(--t-surface)" /></span>
            </div>
            <div key={progress.stage} className="yti-run-title">{t(`import.stage_${progress.stage}`)}</div>
            <div className="yti-run-detail">
              {progress.stage === 'reading' && t('import.detail_reading')}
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
                <LinkIcon size={17} />
                <input
                  ref={input}
                  value={url}
                  onChange={e => { setUrl(e.target.value); setError(''); }}
                  onKeyDown={e => { if (e.key === 'Enter') submit(); }}
                  placeholder="https://www.youtube.com/playlist?list=..."
                  aria-label={t('import.link_label')}
                  autoFocus
                />
                {ok ? <CircleCheck size={18} className="is-ok-icon" /> : canPaste && (
                  <button type="button" className="yti-paste" onClick={paste}>
                    <ClipboardPaste size={15} />{t('import.paste')}
                  </button>
                )}
              </label>
              <div className={`yti-hint${videoOnly ? ' is-warn' : ok ? ' is-ok' : ''}`}>
                {videoOnly ? t('import.hint_video') : ok ? t('import.hint_ok') : t('import.hint_empty')}
              </div>
            </div>

            <div className="yti-titles">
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
            </div>

            {/* The single most common failure is pointing this at a private
                playlist, which YouTube refuses with a bare 403. Say so up front
                rather than only in the error message. */}
            <ul className="yti-facts">
              <li><span className="yti-fact-icon"><LockOpen size={16} /></span><span><b>{t('import.fact_public_title')}</b>{t('import.fact_public')}</span></li>
              <li><span className="yti-fact-icon"><Wifi size={16} /></span><span><b>{t('import.fact_stream_title')}</b>{t('import.fact_stream')}</span></li>
              <li><span className="yti-fact-icon"><Tags size={16} /></span><span><b>{t('import.fact_tags_title')}</b>{t('import.fact_tags')}</span></li>
            </ul>

            {error && <div className="md-error" role="alert">{error}</div>}
          </>
        )}
      </div>

      <div className="md-foot">
        <button type="button" className="md-btn" onClick={onClose} disabled={loading}>{t('import.cancel')}</button>
        <button type="button" className="md-btn md-btn--primary" onClick={submit} disabled={loading || !ok}>
          <Download size={16} />
          {loading ? t('import.loading') : t('import.confirm')}
        </button>
      </div>
    </Modal>
  );
}
