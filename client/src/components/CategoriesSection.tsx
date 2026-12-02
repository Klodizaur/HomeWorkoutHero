import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FolderPlus, Pencil, Plus, X } from 'lucide-react';
import { confirmDialog } from '../lib/confirm';
import { notify } from '../lib/notify';
import { addCategory, removeCategory, renameCategory, useCategories } from '../lib/planCategories';
import '../styles/builder.css';

/**
 * Settings: the plan categories you made up yourself. Rename one (its plans go
 * with it), delete one (its plans stay, without a category), or add one to
 * have it ready in the plan builder.
 */
export default function CategoriesSection() {
  const { t } = useTranslation();
  const categories = useCategories();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const create = async () => {
    if (!name.trim()) return;
    if (await addCategory(name.trim())) { setAdding(false); setName(''); }
    else notify(t('categories.cant_add'));
  };
  const rename = async (from: string) => {
    const to = draft.trim();
    setEditing(null);
    if (!to || to === from) return;
    if (!(await renameCategory(from, to))) notify(t('categories.cant_add'));
  };
  const remove = async (cat: { name: string; plans: number }) => {
    const ok = await confirmDialog({
      title: t('categories.delete_title', { name: cat.name }),
      message: cat.plans ? t('categories.delete_msg', { count: cat.plans }) : t('categories.delete_msg_empty'),
      confirmLabel: t('tags.delete'),
      danger: true,
    });
    if (ok && (await removeCategory(cat.name))) notify(t('categories.removed'), 'ok');
  };

  return (
    <section className="st-card">
      <header>
        <h2>{t('categories.yours')}</h2>
        <p>{t('categories.yours_msg')}</p>
      </header>
      <div className="ap">
        <div className="ap-chips">
          {categories.length === 0 && !adding && <p className="ap-none">{t('categories.none')}</p>}
          {categories.map(cat => editing === cat.name ? (
            <span key={cat.name} className="ap-chip ap-chip--mine is-on">
              <input className="cat-rename" autoFocus value={draft} maxLength={60} aria-label={t('categories.rename')}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void rename(cat.name); } if (e.key === 'Escape') setEditing(null); }} />
              <button type="button" className="ap-chip-icon" aria-label={t('categories.rename')} onClick={() => void rename(cat.name)}><Check size={14} /></button>
            </span>
          ) : (
            <span key={cat.name} className="ap-chip ap-chip--mine">
              <button type="button" className="ap-chip-icon" aria-label={t('categories.rename')} title={t('categories.rename')} onClick={() => { setEditing(cat.name); setDraft(cat.name); }}>
                <Pencil size={13} />
              </button>
              <span>{cat.name}</span>
              {cat.plans > 0 && <span className="cat-count">{cat.plans}</span>}
              <button type="button" className="ap-chip-x" aria-label={t('categories.delete_title', { name: cat.name })} onClick={() => void remove(cat)}>
                <X size={13} />
              </button>
            </span>
          ))}
          {!adding && (
            <button type="button" className="ap-chip ap-chip--new" onClick={() => setAdding(true)}>
              <Plus size={15} /><span>{t('categories.new')}</span>
            </button>
          )}
        </div>
        {adding && (
          <div className="ap-new">
            <div className="ap-new-row">
              <FolderPlus size={17} className="cat-new-icon" />
              <input type="text" autoFocus value={name} maxLength={60} placeholder={t('categories.new_name')} aria-label={t('categories.new_name')}
                onChange={e => setName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } if (e.key === 'Escape') setAdding(false); }} />
              <button type="button" className="ap-new-add" disabled={!name.trim()} onClick={() => void create()}>{t('activities.add')}</button>
              <button type="button" className="ap-new-cancel" aria-label={t('profile.cancel')} onClick={() => setAdding(false)}><X size={15} /></button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
