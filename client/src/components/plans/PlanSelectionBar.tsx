import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, CheckSquare, Copy, FolderInput, Plus, Square, Trash2, Upload, X } from 'lucide-react';
import Modal, { CloseButton } from '../modal/Modal';
import { addCategory, useCategories } from '../../lib/planCategories';
import '../../styles/selection.css';

/** The bar along the bottom while plans are picked: how many, all or none, and what to do with them. */
export default function PlanSelectionBar({ count, total, onSelectAll, onClear, onExit, onMove, onDuplicate, onExport, onDelete }: {
  count: number;
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
  onExit: () => void;
  onMove: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const all = count > 0 && count >= total;
  const none = count === 0;
  // Into <body>: the page's fade-in leaves a transform on <main>.
  return createPortal(
    <div className="sel-bar" role="toolbar" aria-label={t('plans.select_bar')}>
      <button type="button" className="sel-x" onClick={onExit} aria-label={t('library.select_cancel')} title={t('library.select_cancel')}><X size={18} /></button>
      <span className="sel-count">{t('plans.n_selected', { count })}</span>
      <button type="button" className="sel-btn" onClick={all ? onClear : onSelectAll} title={t(all ? 'library.deselect_all' : 'library.select_all', { count: total })}>
        {all ? <Square size={16} /> : <CheckSquare size={16} />}
        <span>{t(all ? 'library.deselect_all' : 'library.select_all', { count: total })}</span>
      </button>
      <button type="button" className="sel-btn" disabled={none} onClick={onDuplicate} title={t('plans.duplicate')}><Copy size={16} /><span>{t('plans.duplicate')}</span></button>
      <button type="button" className="sel-btn" disabled={none} onClick={onExport} title={t('transfer.export_btn')}><Upload size={16} /><span>{t('transfer.export_btn')}</span></button>
      <button type="button" className="sel-btn sel-btn--danger" disabled={none} onClick={onDelete} title={t('plans.delete')}><Trash2 size={16} /><span>{t('plans.delete')}</span></button>
      <button type="button" className="sel-btn sel-btn--main" disabled={none} onClick={onMove}><FolderInput size={16} /><span>{t('plans.move_to_category')}</span></button>
    </div>,
    document.body
  );
}

/**
 * Where the picked plans go: a built-in category, one of your own, a new one
 * typed straight into a chip, or no category at all.
 */
export function MoveToCategoryModal({ count, presets, onPick, onClose }: {
  count: number;
  presets: { value: string; label: string }[];
  /** null: no category. */
  onPick: (category: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const custom = useCategories();
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');

  const commit = async () => {
    const name = draft.trim();
    if (!name) { setTyping(false); return; }
    const preset = presets.find(p => p.label.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (preset) { onPick(preset.value); return; }
    const saved = await addCategory(name);
    onPick(saved?.name ?? name);
  };

  return (
    <Modal width={560} onClose={onClose} label={t('plans.move_title', { count })}>
      <div className="md-head">
        <div className="md-head-text">
          <h2 className="md-title">{t('plans.move_title', { count })}</h2>
          <div className="md-sub">{t('plans.move_sub')}</div>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="md-body">
        <div className="pb-cats">
          {presets.map(p => <button key={p.value} type="button" className="pb-cat" onClick={() => onPick(p.value)}>{p.label}</button>)}
          {custom.map(c => <button key={c.name} type="button" className="pb-cat" onClick={() => onPick(c.name)}>{c.name}</button>)}
          {typing ? (
            <span className="pb-cat pb-cat--typing">
              <input autoFocus value={draft} maxLength={60} size={Math.max(draft.length, 12)} placeholder={t('categories.new_name')} aria-label={t('categories.new_name')}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } if (e.key === 'Escape') { setTyping(false); setDraft(''); } }} />
              <button type="button" className="pb-cat-ok" aria-label={t('activities.add')} disabled={!draft.trim()} onClick={() => void commit()}><Check size={14} /></button>
            </span>
          ) : (
            <button type="button" className="pb-cat pb-cat--new" onClick={() => setTyping(true)}><Plus size={15} />{t('plans.category_new')}</button>
          )}
        </div>
        <button type="button" className="rx-link pl-move-none" onClick={() => onPick(null)}>{t('plans.move_none')}</button>
      </div>
    </Modal>
  );
}
