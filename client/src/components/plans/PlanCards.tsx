import { ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, Folder, Heart, HardDriveUpload, Image as ImageIcon, MoreHorizontal, RefreshCw, Pause, Pencil, Play, Plus, Snowflake, Trash2, WifiOff, X, Check } from 'lucide-react';
import { isTv } from '../../lib/tv';
import { CompletedBadge } from '../library/LibraryCards';
import PausedIcon from '../PausedIcon';
import '../../styles/collage.css';
import '../../styles/selection.css';

/** What a card needs to know about a plan, already resolved by the page. */
export interface PlanCardData {
  id: string;
  name: string;
  cover: string | null;
  blur: boolean;
  workoutCount: number;
  /** Equipment already turned into display labels. */
  equipment: string[];
  hasExternal: boolean;
  favorite: boolean;
  /** Times the whole plan has been finished. */
  completions: number;
  /** The plan's first few video pictures: its cover as a collage when it has no picture of its own. */
  thumbs?: string[];
}

/** A cover made of a plan's video pictures, like a playlist's: up to four, side by side. */
export function CoverCollage({ thumbs, className = '' }: { thumbs: string[]; className?: string }) {
  const shown = thumbs.slice(0, 4);
  return (
    <span className={`pl-collage is-${shown.length} ${className}`}>
      {shown.map(src => <img key={src} src={src} alt="" loading="lazy" />)}
    </span>
  );
}

/**
 * A plan's picture in a small spot (a chip, a list row, a sheet): its own
 * cover, else the collage of its first videos (as on its card), else the logo.
 * Fills its container; give the container `is-empty` when `planThumbEmpty`.
 */
export function PlanThumb({ cover, blur = false, thumbs, fallback }: {
  cover: string | null | undefined;
  blur?: boolean;
  /** The plan's first video pictures, as URLs. */
  thumbs?: string[];
  /** What shows with neither; the logo by default. */
  fallback?: ReactNode;
}) {
  const [gone, setGone] = useState(false);
  useEffect(() => setGone(false), [cover]);
  if (cover && !gone) return <img src={cover} alt="" loading="lazy" className={blur ? 'is-blurred' : undefined} onError={() => setGone(true)} />;
  if (thumbs?.length) return <span className="pl-thumb-fill"><CoverCollage thumbs={thumbs} /></span>;
  return <>{fallback ?? <img src="/logo.png" alt="" />}</>;
}
export const planThumbEmpty = (cover: string | null | undefined, thumbs?: string[]) => !cover && !thumbs?.length;

/** The first few distinct video pictures of a schedule, in order, as URLs: a plan's collage. */
export function scheduleThumbs(schedule: { workout?: { videos?: { thumbnail?: string | null }[] } | null }[] | undefined): string[] {
  const out: string[] = [];
  for (const day of schedule || []) {
    for (const v of day.workout?.videos || []) {
      const src = v.thumbnail ? `/thumbnails/${v.thumbnail}` : null;
      if (src && !out.includes(src)) out.push(src);
      if (out.length === 4) return out;
    }
  }
  return out;
}

function PlanCover({ plan, className, onFavorite }: { plan: PlanCardData; className: string; onFavorite?: () => void }) {
  const { t } = useTranslation();
  // A cover picture that's gone (its file deleted or lost): the plan shows its
  // video collage instead, as if it never had one, rather than a broken image.
  const [coverGone, setCoverGone] = useState(false);
  useEffect(() => setCoverGone(false), [plan.cover]);
  const cover = coverGone ? null : plan.cover;
  return (
    <div className={`${className} pl-cover${cover || plan.thumbs?.length ? '' : ' pl-cover--empty'}`}>
      {cover ? (
        <img src={cover} alt="" className={plan.blur ? 'is-blurred' : undefined} onError={() => setCoverGone(true)} />
      ) : plan.thumbs?.length ? (
        <CoverCollage thumbs={plan.thumbs} />
      ) : (
        <img src="/logo.png" alt="" className="pl-cover-logo" />
      )}
      <CompletedBadge count={plan.completions} labelKey="plans.finished_times" />
      {onFavorite && (
        <button
          type="button"
          className={`rx-heart${plan.favorite ? ' is-on' : ''}`}
          aria-pressed={plan.favorite}
          aria-label={t(plan.favorite ? 'plans.unfavorite' : 'plans.favorite')}
          title={t(plan.favorite ? 'plans.unfavorite' : 'plans.favorite')}
          onClick={e => { e.stopPropagation(); onFavorite(); }}
        >
          <Heart size={15} />
        </button>
      )}
    </div>
  );
}

/** Equipment as read-only tags. A plan with none says so, rather than a gap. */
function EquipmentTags({ labels }: { labels: string[] }) {
  const { t } = useTranslation();
  return (
    <div className="rx-tags rx-tags--2">
      {labels.length > 0 ? (
        labels.map(label => (
          <span key={label} className="rx-tag rx-tag--gear" title={label}>{label}</span>
        ))
      ) : (
        <span className="rx-tag rx-tag--gear">{t('plans.no_equipment_tag')}</span>
      )}
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon: ReactNode;
  danger?: boolean;
  run: () => void;
}

/** The ⋯ button and its popover. Closes on an outside click or Escape. */
export function PlanMenu({ items, className }: { items: MenuItem[]; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`pl-menu${className ? ` ${className}` : ''}`} ref={ref} onClick={e => e.stopPropagation()}>
      <button
        type="button"
        className="pl-menu-btn"
        aria-label={t('plans.more_actions')}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className="pl-menu-pop" role="menu">
          {items.map(item => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? 'is-danger' : undefined}
              onClick={() => { setOpen(false); item.run(); }}
            >
              {item.icon}<span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OfflineNote({ show }: { show: boolean }) {
  const { t } = useTranslation();
  if (!show) return null;
  return (
    <span className="pl-offline" title={t('plans.needs_internet_hint')}>
      <WifiOff size={12} />
      {t('plans.needs_internet')}
    </span>
  );
}

export interface ActivePlanCardProps {
  plan: PlanCardData;
  slot: 'main' | 'extra';
  category: string | null;
  frozen: boolean;
  /** Paused by Take it easy (its own card sits beside this one) rather than frozen by hand. */
  easy?: boolean;
  /** Offered on the main plan: a few lighter days (TakeItEasySheet). */
  onTakeItEasy?: () => void;
  status: string;
  done: number;
  freezeBusy: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onFreeze: () => void;
  onDeactivate: () => void;
  onChangeCover: () => void;
  onBackup: () => void;
  onFavorite: () => void;
}

export function ActivePlanCard(props: ActivePlanCardProps) {
  const { t } = useTranslation();
  const { plan, frozen } = props;
  const pct = plan.workoutCount > 0 ? Math.min(100, (props.done / plan.workoutCount) * 100) : 0;

  return (
    <div
      className={`rx-card pl-active${props.easy ? ' is-paused' : ''}`}
      role="button"
      tabIndex={0}
      onClick={props.onOpen}
      onKeyDown={e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          props.onOpen();
        }
      }}
    >
      <div className="pl-active-media">
        {/* Paused for a break, the whole card greys out instead (see .pl-active.is-paused). */}
        <PlanCover plan={plan} className={`pl-active-cover${frozen && !props.easy ? ' is-frozen' : ''}`} onFavorite={props.onFavorite} />
        <div className="pl-pills">
          <span className={`pl-pill pl-pill--${props.slot}`}>
            {t(props.slot === 'extra' ? 'plans.slot_extra' : 'plans.slot_main')}
          </span>
          {props.category && <span className="pl-pill pl-pill--dark">{props.category}</span>}
          {frozen && (
            <span className="pl-pill pl-pill--frozen">
              {props.easy ? <Pause size={12} /> : <Snowflake size={12} />}
              {t(props.easy ? 'easy.paused_pill' : 'plans.frozen')}
            </span>
          )}
        </div>
        {/* Cover and backup need files from the computer, so there's no menu on the
            TV, where selecting the card opens the plan anyway. */}
        {!isTv && (
          <PlanMenu
            className="pl-menu--cover"
            items={[
              { label: t('plans.view_plan'), icon: <Eye size={16} />, run: props.onOpen },
              { label: t('plans.change_cover'), icon: <ImageIcon size={16} />, run: props.onChangeCover },
              { label: t('plans.backup_plan'), icon: <HardDriveUpload size={16} />, run: props.onBackup },
            ]}
          />
        )}
      </div>

      <div className="pl-active-body">
        <div className="pl-active-name">{plan.name}</div>
        <div className="pl-active-meta">
          <strong>{props.status}</strong> · {t('plans.workout_count', { count: plan.workoutCount })}
          <OfflineNote show={plan.hasExternal} />
        </div>
        <EquipmentTags labels={plan.equipment} />

        <div className="pl-active-progress">
          <div className={`rx-progress${frozen ? ' rx-progress--paused' : ''}`}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <span>{t('plans.progress_done', { done: props.done, total: plan.workoutCount })}</span>
        </div>

        <div className="pl-active-actions" onClick={e => e.stopPropagation()}>
          {!isTv && (
            <button type="button" className="pl-soft-btn" onClick={props.onEdit}>
              <Pencil size={15} />
              {t('plans.edit')}
            </button>
          )}
          {/* Frozen by hand (before breaks existed): it can still be resumed here.
              Otherwise a few days off are a break, from Swap days, which also
              covers unwell and period. Paused by a break, its own card has the way back. */}
          {frozen && !props.easy ? (
            <button type="button" className="pl-soft-btn" disabled={props.freezeBusy} onClick={props.onFreeze}>
              <Play size={15} />
              {t('plans.resume')}
            </button>
          ) : !frozen && props.onTakeItEasy ? (
            <button type="button" className="pl-soft-btn pl-swap-btn" onClick={props.onTakeItEasy}>
              <RefreshCw size={15} />
              {t('easy.swap_go')}
            </button>
          ) : null}
          <button type="button" className="pl-soft-btn pl-soft-btn--danger" onClick={props.onDeactivate}>
            {t('plans.deactivate')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A Take it easy break, as its own card beside the plan it pauses: what fills
 * the days (or just rest), how far in you are, when the plan picks up, and the
 * way back.
 */
export function BreakPlanCard(props: {
  name: string | null;
  /** Why: 'easy', 'unwell' or 'period'. */
  reason?: string;
  cover: string | null;
  /** The break plan's first video pictures, for a collage when it has no cover. */
  thumbs?: string[];
  day: number;
  days: number;
  start: string;
  until: string;
  resumes: string;
  mainName: string;
  done: number;
  total: number;
  busy: boolean;
  formatDate: (iso: string) => string;
  onOpen?: () => void;
  onEnd: () => void;
}) {
  const { t } = useTranslation();
  const running = props.day >= 1;
  return (
    <div
      className="rx-card pl-active pl-break"
      role={props.onOpen ? 'button' : undefined}
      tabIndex={props.onOpen ? 0 : undefined}
      onClick={props.onOpen}
      onKeyDown={props.onOpen ? e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); props.onOpen!(); }
      } : undefined}
    >
      <div className="pl-active-media">
        <div className={`pl-active-cover pl-cover pl-break-cover${planThumbEmpty(props.cover, props.thumbs) ? ' is-rest' : ''}`}>
          <PlanThumb cover={props.cover} thumbs={props.thumbs} fallback={<PausedIcon reason={props.reason ?? 'easy'} size={40} />} />
        </div>
        <div className="pl-pills">
          <span className="pl-pill pl-pill--easy"><PausedIcon reason={props.reason ?? 'easy'} size={12} />{t(`easy.reason_${props.reason ?? 'easy'}`)}</span>
        </div>
      </div>
      <div className="pl-active-body">
        <div className="pl-active-name">{props.name ?? t(`easy.rest_${props.reason ?? 'easy'}`)}</div>
        <div className="pl-active-meta">
          <strong>{running
            ? t('easy.break_running', { day: props.day, days: props.days, date: props.formatDate(props.until) })
            : t('easy.break_soon', { date: props.formatDate(props.start), count: props.days })}</strong>
        </div>
        <div className="pl-break-resume">{t('easy.resumes', { plan: props.mainName, date: props.formatDate(props.resumes) })}</div>
        <div className="pl-break-track" aria-hidden="true">
          {Array.from({ length: props.days }, (_, i) => (
            <i key={i} className={i + 1 < props.day ? 'is-past' : i + 1 === props.day ? 'is-now' : ''} />
          ))}
        </div>
        {props.total > 0 && (
          <div className="pl-active-progress">
            <div className="rx-progress pl-break-progress"><span style={{ width: `${(props.done / props.total) * 100}%` }} /></div>
            <span>{t('plans.progress_done', { done: props.done, total: props.total })}</span>
          </div>
        )}
        <div className="pl-active-actions" onClick={e => e.stopPropagation()}>
          <button type="button" className="pl-soft-btn pl-break-end" disabled={props.busy} onClick={props.onEnd}>
            <Play size={15} />
            {t(running ? 'easy.back' : 'easy.back_soon')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptySlot({ slot, onDismiss, onAdd }: { slot: 'main' | 'extra'; onDismiss?: () => void; onAdd?: () => void }) {
  const { t } = useTranslation();
  return (
    // Clicking the empty card picks a plan for it; the × only hides the card.
    <div
      className={`pl-empty-slot${onAdd ? ' is-clickable' : ''}`}
      role={onAdd ? 'button' : undefined}
      tabIndex={onAdd ? 0 : undefined}
      aria-label={onAdd ? t('plans.quick_title') : undefined}
      onClick={onAdd}
      onKeyDown={onAdd ? e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onAdd(); }
      } : undefined}
    >
      {onDismiss && (
        <button
          type="button"
          className="pl-empty-dismiss"
          aria-label={t('plans.hide_extra_slot')}
          title={t('plans.hide_extra_slot')}
          onClick={e => { e.stopPropagation(); onDismiss(); }}
        >
          <X size={16} />
        </button>
      )}
      <div className="pl-empty-icon"><Plus size={22} /></div>
      <div>
        <div className="pl-empty-kind">
          {t(slot === 'extra' ? 'plans.slot_extra_caps' : 'plans.slot_main_caps')}
        </div>
        <div className="pl-empty-note">{t(onAdd ? 'plans.slot_empty_pick' : 'plans.slot_empty')}</div>
      </div>
    </div>
  );
}

export interface PlanCardProps {
  plan: PlanCardData;
  /** Picking plans (the Plans page's Select): a tap picks instead of opening. */
  selecting?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onOpen: () => void;
  onStart: () => void;
  onEdit: () => void;
  onChangeCover: () => void;
  onBackup: () => void;
  onFavorite: () => void;
  onDelete: () => void;
}

export function PlanCard({ plan, onOpen, onStart, onEdit, onChangeCover, onBackup, onFavorite, onDelete, selecting, selected, onSelect }: PlanCardProps) {
  const { t } = useTranslation();
  const tap = selecting && onSelect ? onSelect : onOpen;

  return (
    <div
      className={`rx-card pl-card${selected ? ' is-selected' : ''}`}
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? Boolean(selected) : undefined}
      data-sel-id={onSelect ? plan.id : undefined}
      onClick={tap}
      onKeyDown={e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          tap();
        }
      }}
    >
      <PlanCover plan={plan} className="pl-card-cover" onFavorite={selecting ? undefined : onFavorite} />
      {onSelect && (
        <button
          type="button"
          className={`lib-check pl-check${selected ? ' is-on' : ''}`}
          aria-pressed={Boolean(selected)}
          aria-label={t(selected ? 'plans.select_off' : 'plans.select_on', { name: plan.name })}
          onClick={e => { e.stopPropagation(); onSelect(); }}
        >
          <Check size={15} strokeWidth={3} />
        </button>
      )}

      <div className="pl-card-body">
        <div className="pl-card-top">
          <div className="pl-card-name">{plan.name}</div>
          <PlanMenu
            items={isTv
              // On the TV: no builder, no files. Deleting still works there.
              ? [{ label: t('plans.delete'), icon: <Trash2 size={16} />, danger: true, run: onDelete }]
              : [
                // Tapping the card opens it too, but that isn't obvious, so the
                // menu says so.
                { label: t('plans.view_plan'), icon: <Eye size={16} />, run: onOpen },
                { label: t('plans.edit_plan'), icon: <Pencil size={16} />, run: onEdit },
                { label: t('plans.change_cover'), icon: <ImageIcon size={16} />, run: onChangeCover },
                { label: t('plans.backup_plan'), icon: <HardDriveUpload size={16} />, run: onBackup },
                { label: t('plans.delete'), icon: <Trash2 size={16} />, danger: true, run: onDelete },
              ]}
          />
        </div>

        <div className="pl-card-count">
          {t('plans.workout_count', { count: plan.workoutCount })}
          <OfflineNote show={plan.hasExternal} />
        </div>
        <EquipmentTags labels={plan.equipment} />

        <div className="pl-card-spacer" />
        <button
          type="button"
          className="pl-start-btn"
          onClick={e => { e.stopPropagation(); onStart(); }}
        >
          <Play size={15} />
          {t('plans.start_plan')}
        </button>
      </div>
    </div>
  );
}

/**
 * A plan category as a folder (the Plans page's folder view): a cover from one
 * of its plans, its name and how many plans it holds. Cards stacked behind the
 * cover say "more inside".
 */
export function PlanFolderCard({ title, count, cover, blur, thumbs, favorites, onOpen }: {
  title: string;
  count: number;
  cover: string | null;
  blur: boolean;
  /** A plan's video pictures, for a collage when no plan in the folder has a cover. */
  thumbs?: string[];
  favorites?: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className="pl-folder" onClick={onOpen}>
      <span className="pl-folder-cover">
        <span className={`pl-folder-img pl-cover${planThumbEmpty(cover, thumbs) ? ' pl-cover--empty' : ''}`}>
          <PlanThumb cover={cover} blur={blur} thumbs={thumbs} fallback={<Folder size={30} className="pl-folder-icon" />} />
          {favorites && <span className="rx-heart is-on pl-folder-heart"><Heart size={15} /></span>}
        </span>
      </span>
      <span className="pl-folder-name">{title}</span>
      <span className="pl-folder-count">{t('plans.n_plans', { count })}</span>
    </button>
  );
}
