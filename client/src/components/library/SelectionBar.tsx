import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CheckSquare, FolderInput, Heart, HeartOff, Sparkles, Square, Tags, X } from 'lucide-react';
import '../../styles/selection.css';

/** The bar along the bottom while videos are picked: how many, all or none, and what to do with them. */
export default function SelectionBar({ count, total, onSelectAll, onClear, onEditTags, onExit, allFavorite, onFavorite, onMove, canMove, onCleanup }: {
  count: number;
  /** How many could be picked here (the videos on screen). */
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
  onEditTags: () => void;
  onExit: () => void;
  /** Every picked video is starred already, so the button takes them off. */
  allFavorite?: boolean;
  onFavorite?: () => void;
  /** Move to another folder; left out where there are no YouTube videos. */
  onMove?: () => void;
  /** Whether any picked video can be moved (files on the computer can't). */
  canMove?: boolean;
  /** AI description clean-up; left out when AI isn't set up. */
  onCleanup?: () => void;
}) {
  const { t } = useTranslation();
  const all = count > 0 && count >= total;
  // Into <body>: the page's fade-in leaves a transform on <main>, which would
  // pin a fixed bar to the page instead of the screen.
  return createPortal(
    <div className="sel-bar" role="toolbar" aria-label={t('library.select_bar')}>
      <button type="button" className="sel-x" onClick={onExit} aria-label={t('library.select_cancel')} title={t('library.select_cancel')}><X size={18} /></button>
      <span className="sel-count">{t('library.n_selected', { count })}</span>
      <button type="button" className="sel-btn" onClick={all ? onClear : onSelectAll}>
        {all ? <Square size={16} /> : <CheckSquare size={16} />}
        <span>{t(all ? 'library.deselect_all' : 'library.select_all', { count: total })}</span>
      </button>
      {onFavorite && (
        <button type="button" className="sel-btn" disabled={count === 0} onClick={onFavorite} title={t(allFavorite ? 'library.bulk_unfavorite' : 'library.bulk_favorite')}>
          {allFavorite ? <HeartOff size={16} /> : <Heart size={16} />}
          <span>{t(allFavorite ? 'library.bulk_unfavorite' : 'library.bulk_favorite')}</span>
        </button>
      )}
      {onMove && (
        <button type="button" className="sel-btn" disabled={!canMove} onClick={onMove} title={t(count > 0 && !canMove ? 'library.move_only_youtube' : 'library.move_to_folder')}>
          <FolderInput size={16} /><span>{t('library.move')}</span>
        </button>
      )}
      {onCleanup && (
        <button type="button" className="sel-btn" disabled={count === 0} onClick={onCleanup} title={t('ai.cleanup_album')}>
          <Sparkles size={16} /><span>{t('library.bulk_clean')}</span>
        </button>
      )}
      <button type="button" className="sel-btn sel-btn--main" disabled={count === 0} onClick={onEditTags}>
        <Tags size={16} /><span>{t('library.edit_tags')}</span>
      </button>
    </div>,
    document.body
  );
}
