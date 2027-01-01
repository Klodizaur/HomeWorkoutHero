import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, FolderInput, Plus, X } from 'lucide-react';
import { Video } from '../../types/video';
import { FolderChoice, folderName, GENERAL_FOLDER, isValidChoice, isYoutubeFolder, moveVideos, YoutubeFolder } from '../../lib/youtubeFolders';
import { isExternalVideo } from '../../lib/paths';
import { notify } from '../../lib/notify';
import YouTubeGlyph from '../icons/YouTubeGlyph';
import Modal, { CloseButton } from '../modal/Modal';
import '../../styles/builder.css';
import '../../styles/youtube-import.css';

/**
 * Which folder a YouTube video goes in: "From YouTube", one that's there (its
 * own folders first, then imported playlists), or a new one typed in place.
 */
export function FolderPicker({ value, onChange, onSubmit }: {
  value: FolderChoice | null;
  onChange: (choice: FolderChoice) => void;
  /** Enter in the new folder's name. */
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const [folders, setFolders] = useState<YoutubeFolder[]>([]);
  useEffect(() => {
    let live = true;
    fetch('/api/external/folders').then(r => r.json()).then(d => { if (live) setFolders(d?.folders || []); }).catch(() => { /* the general folder and a new one still work */ });
    return () => { live = false; };
  }, []);

  const general = folders.find(f => f.id === GENERAL_FOLDER) ?? { id: GENERAL_FOLDER, title: null, count: 0 };
  const others = folders.filter(f => f.id !== GENERAL_FOLDER).sort((a, b) => Number(isYoutubeFolder(b.id)) - Number(isYoutubeFolder(a.id)));
  const picked = value && 'id' in value ? value.id : null;
  const naming = value && 'name' in value ? value.name : null;

  return (
    <div className="pb-cats yti-folders" role="group" aria-label={t('library.folder')}>
      {[general, ...others].map(f => (
        <button key={f.id} type="button" className={`pb-cat${picked === f.id ? ' is-on' : ''}`} aria-pressed={picked === f.id} onClick={() => onChange({ id: f.id })}>
          {isYoutubeFolder(f.id) && f.id !== GENERAL_FOLDER ? <Folder size={14} /> : <YouTubeGlyph size={15} knockout={picked === f.id ? 'var(--t-btn)' : 'var(--t-surface)'} />}
          <span className="yti-folder-name">{folderName(f, t)}</span>
        </button>
      ))}
      {naming !== null ? (
        <span className="pb-cat pb-cat--typing">
          <input
            autoFocus
            value={naming}
            maxLength={120}
            size={Math.max(naming.length, 14)}
            placeholder={t('library.new_folder_name')}
            aria-label={t('library.new_folder_name')}
            onChange={e => onChange({ name: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); onSubmit(); }
              if (e.key === 'Escape') { e.stopPropagation(); onChange({ id: GENERAL_FOLDER }); }
            }}
          />
          <button type="button" className="pb-cat-x" aria-label={t('import.cancel')} onClick={() => onChange({ id: GENERAL_FOLDER })}><X size={14} /></button>
        </span>
      ) : (
        <button type="button" className="pb-cat pb-cat--new" onClick={() => onChange({ name: '' })}><Plus size={15} />{t('library.new_folder')}</button>
      )}
    </div>
  );
}

/** Move YouTube videos to another folder. Files on the computer stay in the folders they're really in. */
export default function MoveToFolderModal({ videos, onClose, onMoved }: {
  videos: Video[];
  onClose: () => void;
  onMoved: (movedIds: Set<string>, change: Pick<Video, 'external_playlist_id' | 'external_playlist_title'>) => void;
}) {
  const { t } = useTranslation();
  const movable = videos.filter(isExternalVideo);
  const staying = videos.length - movable.length;
  // Start on the folder they're in, when they share one.
  const here = new Set(movable.map(v => v.external_playlist_id));
  const only = here.size === 1 ? [...here][0] : null;
  const [choice, setChoice] = useState<FolderChoice | null>(only ? { id: only } : null);
  const [busy, setBusy] = useState(false);
  const ready = !busy && movable.length > 0 && choice !== null && isValidChoice(choice) && !('id' in choice && choice.id === only);

  const move = async () => {
    if (!ready || !choice) return;
    setBusy(true);
    try {
      const { movedIds, change } = await moveVideos(movable.map(v => v.id), choice);
      notify(t('library.moved', { count: movedIds.size, folder: folderName({ id: change.external_playlist_id, title: change.external_playlist_title }, t) }), 'ok');
      onMoved(movedIds, change);
    } catch {
      notify(t('settings.failed_save'));
      setBusy(false);
    }
  };

  return (
    <Modal width={560} onClose={onClose} busy={busy} label={t('library.move_title', { count: movable.length })}>
      <div className="md-head">
        <div className="md-head-text">
          <h2 className="md-title">{t('library.move_title', { count: movable.length })}</h2>
          <div className="md-sub">{staying > 0 ? t('library.move_local_stay', { count: staying }) : t('library.move_sub')}</div>
        </div>
        <CloseButton onClick={onClose} disabled={busy} />
      </div>
      <div className="md-body">
        <FolderPicker value={choice} onChange={setChoice} onSubmit={() => void move()} />
      </div>
      <div className="md-foot">
        <button type="button" className="md-btn" onClick={onClose} disabled={busy}>{t('import.cancel')}</button>
        <button type="button" className="md-btn md-btn--primary" onClick={() => void move()} disabled={!ready}>
          <FolderInput size={16} />{t('library.move')}
        </button>
      </div>
    </Modal>
  );
}
