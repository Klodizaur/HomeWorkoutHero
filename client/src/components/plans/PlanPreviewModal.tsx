import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Check, Clock, Copy, ListChecks, Pencil, Play, Trash2, Upload, X, Image as ImageIcon } from 'lucide-react';
import { NoteIcon } from '../calendar/NoteDay';
import { isTv } from '../../lib/tv';
import Modal from '../modal/Modal';
import { formatDuration, stripVideoExt } from '../../lib/videoTags';
import { useMetaLabels } from '../../lib/labels';
import { groupBySlots } from '../../lib/builderModel';
import type { Video } from '../../types/video';
import type { Slot } from './StartPlanSheet';
import YouTubeGlyph from '../icons/YouTubeGlyph';
import '../../styles/freeplans.css';
import '../../styles/planpreview.css';

export interface PreviewDay {
  id: string;
  name: string;
  sequence_order: number;
  /** A text-only day: its name is the note, it has no videos. */
  placeholder?: boolean;
  /** A placeholder's planned length in minutes, when given. */
  minutes?: number | null;
  /** What a text day is: videos still to come, or an activity of its own. */
  kind?: 'placeholder' | 'activity' | null;
  activity?: string | null;
  videos: Video[];
  /** The day in order: videos (by id) and its activities and placeholders. */
  items?: ({ type: 'video'; id: string } | { type: 'activity' | 'placeholder'; key: string; text: string; minutes: number | null; activity: string | null; tags?: { trainingType?: string[]; bodyParts?: string[] } })[];
}

interface Props {
  name: string;
  /** The slot the plan is running in, or null when it isn't active. */
  slot: Slot | null;
  categoryLabel: string | null;
  /** Resolved cover URL, if the plan has one. */
  cover: string | null;
  description?: string | null;
  equipment: string[];
  startDate: string;
  /** Finished workouts, for the progress bar and the check on the first days. */
  done: number;
  days: PreviewDay[];
  loading: boolean;
  /** The plan's rhythm, so the days can be laid out week by week. */
  pattern: number[];
  /** Set when the plan has videos that stream rather than play offline. */
  needsInternet: boolean;
  defaultDate: string;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
  onDeactivate: () => void;
  onStart: (slot: Slot, date: string) => void;
  /** Change the cover (a collage, one picture, or your own image). */
  onChangeCover?: () => void;
}

/** One thing on a day, ready to show: a video (any source) or an activity or placeholder. */
export type Line =
  | { kind: 'video'; thumb: string | null; title: string; seconds: number | null; by?: string | null }
  | { kind: 'text'; type: 'activity' | 'placeholder'; text: string; minutes: number | null; activity: string | null; tags: string[] };

const videoLine = (v: Video): Line => ({ kind: 'video', thumb: v.thumbnail_path ? `/thumbnails/${v.thumbnail_path}` : null, title: stripVideoExt(v.filename), seconds: v.duration_seconds ?? null, by: v.channel_name || null });

/** A day's contents in order: its videos (resolved) and its activities and placeholders. */
function linesOf(day: PreviewDay, tagWord: (type: 'type' | 'body', v: string) => string): Line[] {
  const pool = new Map<string, Video[]>();
  for (const v of day.videos) pool.set(v.id, [...(pool.get(v.id) || []), v]);
  if (day.items?.length) {
    return day.items.flatMap((it): Line[] => {
      if (it.type === 'video') { const v = pool.get(it.id)?.shift(); return v ? [videoLine(v)] : []; }
      const tags = [...(it.tags?.trainingType || []).map(v => tagWord('type', v)), ...(it.tags?.bodyParts || []).map(v => tagWord('body', v))].slice(0, 3);
      return [{ kind: 'text', type: it.type, text: it.text, minutes: it.minutes, activity: it.activity, tags }];
    });
  }
  if (day.placeholder) return [{ kind: 'text', type: day.kind === 'activity' ? 'activity' : 'placeholder', text: day.name, minutes: day.minutes ?? null, activity: day.activity ?? null, tags: [] }];
  return day.videos.map(videoLine);
}

export const daySeconds = (lines: Line[]) =>
  lines.reduce((sum, l) => sum + (l.kind === 'video' ? l.seconds || 0 : (l.minutes || 0) * 60), 0);

/** The square cover: the plan's own picture, or its first video thumbnails side by side. */
export function PlaylistCover({ cover, thumbs }: { cover: string | null; thumbs: string[] }) {
  const pics = thumbs.filter((u, i, a) => a.indexOf(u) === i).slice(0, 4);
  return (
    <div className={`ppx-cover${cover ? '' : ` is-collage is-${Math.max(pics.length, 1)}`}`}>
      {cover
        ? <img src={cover} alt="" />
        : pics.length
          ? pics.map(src => <img key={src} src={src} alt="" loading="lazy" />)
          : <span className="ppx-cover-empty"><ListChecks size={40} /></span>}
    </div>
  );
}

/** The plan week by week, each day with its videos, activities and placeholders in order. */
export function PlaylistDays({ days, weeks, doneUpTo = 0 }: {
  days: { key: string; lines: Line[] }[];
  weeks: { start: number; size: number }[];
  /** Days before this one are shown as done. */
  doneUpTo?: number;
}) {
  const { t } = useTranslation();
  return (
    <>
      {weeks.map((week, w) => {
        const weekSecs = days.slice(week.start, week.start + week.size).reduce((s, d) => s + daySeconds(d.lines), 0);
        return (
          <section key={w} className="ppx-week">
            <div className="ppx-week-head">
              <span>{t('plans.preview_week_n', { n: w + 1 })}</span>
              <em>{t('plans.preview_week_meta', { count: week.size, hours: Math.round((weekSecs / 3600) * 10) / 10 })}</em>
            </div>
            {days.slice(week.start, week.start + week.size).map((day, i) => {
              const index = week.start + i;
              const isDone = index < doneUpTo;
              const mins = Math.round(daySeconds(day.lines) / 60);
              return (
                <div key={day.key} className={`ppx-day${isDone ? ' is-done' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 25}ms` }}>
                  <div className="ppx-day-head">
                    <span className="ppx-day-n">{isDone ? <Check size={13} strokeWidth={3} /> : index + 1}</span>
                    <span className="ppx-day-label">{t('plans.details_day_n', { n: index + 1 })}</span>
                    {mins > 0 && <span className="ppx-day-min"><Clock size={12} />{t('calendar.note_minutes', { count: mins })}</span>}
                  </div>
                  <ul className="ppx-rows">
                    {day.lines.map((line, n) => line.kind === 'video' ? (
                      <li key={`v${n}`} className="ppx-row">
                        <span className="ppx-thumb">
                          {line.thumb ? <img src={line.thumb} alt="" loading="lazy" /> : null}
                          {line.seconds ? <span className="ppx-dur">{formatDuration(line.seconds)}</span> : null}
                        </span>
                        <span className="ppx-row-text">
                          <span className="ppx-row-title">{line.title}</span>
                          {line.by && <span className="ppx-row-by">{t('plans.video_by', { name: line.by })}</span>}
                        </span>
                      </li>
                    ) : (
                      <li key={`t${n}`} className={`ppx-row ppx-row--${line.type}`}>
                        <span className="ppx-thumb ppx-thumb--note">
                          <NoteIcon kind={line.type} activity={line.activity} text={line.text} size={20} />
                          {line.minutes ? <span className="ppx-dur">{t('calendar.note_minutes', { count: line.minutes })}</span> : null}
                        </span>
                        <span className="ppx-row-text">
                          <span className="ppx-row-kicker">{t(line.type === 'activity' ? 'plans.builder_activity_kicker' : 'plans.builder_note_kicker')}{line.tags.length ? ` · ${line.tags.join(', ')}` : ''}</span>
                          <span className="ppx-row-title">{line.text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

/**
 * A plan opened for a look, laid out like a playlist: its cover and what it is
 * on the left, with everything you can do with it; on the right, the plan day
 * by day, each day's videos, activities and placeholders in their order.
 */
export default function PlanPreviewModal(props: Props) {
  const { name, slot, categoryLabel, cover, description, equipment, startDate, done, days, loading, pattern, needsInternet, defaultDate, onClose } = props;
  const { t, i18n } = useTranslation();
  const labels = useMetaLabels();
  const [pickSlot, setPickSlot] = useState<Slot>('main');
  const [date, setDate] = useState(defaultDate);
  const tagWord = (type: 'type' | 'body', v: string) => (type === 'type' ? labels.trainingType(v) : labels.bodyPart(v));

  const dayLines = useMemo(() => days.map(d => linesOf(d, tagWord)), [days, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const weeks = useMemo(
    () => groupBySlots(days.length, pattern).map(({ start, size }) => ({ start, size })),
    [days, pattern]
  );
  const totalSecs = dayLines.reduce((s, l) => s + daySeconds(l), 0);
  const hours = Math.round((totalSecs / 3600) * 10) / 10;
  // No cover of its own: the plan's first four video thumbnails, side by side.
  const collage = useMemo(
    () => days.flatMap(d => d.videos).filter(v => v.thumbnail_path).map(v => `/thumbnails/${v.thumbnail_path}`).filter((u, i, a) => a.indexOf(u) === i).slice(0, 4),
    [days]
  );
  // Who made the videos (YouTube), most used first, and what kinds of workout
  // the plan mixes: shown the way the Free plans library shows them.
  const credits = useMemo(() => {
    const seen = new Map<string, { name: string; url: string | null; n: number }>();
    for (const v of days.flatMap(d => d.videos)) {
      if (!v.channel_name) continue;
      const entry = seen.get(v.channel_name) || { name: v.channel_name, url: v.channel_url || null, n: 0 };
      entry.n += 1;
      seen.set(v.channel_name, entry);
    }
    return [...seen.values()].sort((a, b) => b.n - a.n);
  }, [days]);
  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of days.flatMap(d => d.videos)) for (const tag of new Set(v.training_type || [])) counts.set(tag, (counts.get(tag) || 0) + 1);
    const types = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([tag]) => labels.trainingType(tag));
    // A workout type and a piece of kit can share a name (Treadmill): say it once.
    return [...new Set([...types, ...equipment.slice(0, 2)])];
  }, [days, labels, equipment]);
  const started = new Date(`${startDate}T12:00`).toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' });
  const total = days.length;

  return (
    <Modal width={1080} onClose={onClose} label={name}>
      <button type="button" className="ppx-x" onClick={onClose} aria-label={t('library.close')}><X size={18} /></button>
      <div className="ppx">
        <aside className="ppx-side">
          {props.onChangeCover ? (
            // On a mouse, the button shows over the cover on hover; on a touch
            // screen, where there's no hover, it's always there.
            <div className="ppx-cover-wrap">
              <PlaylistCover cover={cover} thumbs={collage} />
              <button type="button" className="ppx-cover-change" onClick={props.onChangeCover}>
                <ImageIcon size={15} aria-hidden />{t('plans.change_cover_short')}
              </button>
            </div>
          ) : <PlaylistCover cover={cover} thumbs={collage} />}
          <div className="ppx-badges">
            <span className="ppx-badge ppx-badge--kind">{t(slot === 'extra' ? 'plans.slot_extra' : slot === 'main' ? 'plans.slot_main' : 'plans.preview_kind_plan')}</span>
            {categoryLabel && <span className="ppx-badge">{categoryLabel}</span>}
          </div>
          <h1 className="ppx-title">{name}</h1>
          <div className="ppx-meta">
            {[
              t('plans.workout_count', { count: total }),
              weeks.length > 0 ? t('plans.preview_weeks', { count: weeks.length }) : null,
              hours > 0 ? t('plans.preview_hours', { count: hours }) : null,
            ].filter(Boolean).join(' · ')}
          </div>
          {needsInternet && <div className="ppx-meta ppx-meta--soft">{t('plans.needs_internet')}</div>}
          {description && <p className="ppx-desc">{description}</p>}
          {topTags.length > 0 && <div className="fpl-tags">{topTags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          {credits.length > 0 && (
            <p className="fpl-credits">
              <YouTubeGlyph size={15} knockout="var(--t-surface-warm)" />
              <span>
                {t('free_plans.videos_by')}{' '}
                {credits.map((c, i) => (
                  <span key={c.name}>{i > 0 && ', '}{c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{c.name}</a> : c.name}</span>
                ))}
              </span>
            </p>
          )}
          {slot && total > 0 && (
            <div className="ppx-progress">
              <div><i style={{ width: `${Math.min(100, (done / total) * 100)}%` }} /></div>
              <span>{t('plans.progress_done', { done, total })}</span>
            </div>
          )}
          {/* Pinned to the bottom of the column, so they're in view however far it's scrolled. */}
          <div className="ppx-actions ppx-actions--pinned">
            {/* Edit opens the builder and Export saves a file: computer only. */}
            {!isTv && <button type="button" className="ppx-act ppx-act--main" onClick={props.onEdit}><Pencil size={15} />{t('plans.edit')}</button>}
            <button type="button" className="ppx-act" onClick={props.onDuplicate} title={t('plans.duplicate')} aria-label={t('plans.duplicate')}><Copy size={16} /></button>
            {!isTv && <button type="button" className="ppx-act" onClick={props.onExport} title={t('transfer.export_btn')} aria-label={t('transfer.export_btn')}><Upload size={16} /></button>}
            <button type="button" className="ppx-act ppx-act--danger" onClick={props.onDelete} title={t('plans.delete')} aria-label={t('plans.delete')}><Trash2 size={16} /></button>
          </div>
        </aside>

        <section className="ppx-list" aria-label={t('plans.details_days')}>
          {loading ? (
            <p className="pp-muted">{t('plans.details_loading')}</p>
          ) : days.length === 0 ? (
            <p className="pp-muted">{t('plans.details_no_videos')}</p>
          ) : (
            <PlaylistDays days={days.map((d, i) => ({ key: d.id, lines: dayLines[i] }))} weeks={weeks} doneUpTo={slot ? done : 0} />
          )}
        </section>
      </div>

      <div className="pp-foot ppx-foot">
        {slot ? (
          <>
            <div className="pp-foot-info">
              <span className="pp-foot-icon"><Calendar size={16} /></span>
              <div>
                <div className="pp-foot-eyebrow">{t('plans.preview_active', { slot: t(slot === 'extra' ? 'plans.slot_extra' : 'plans.slot_main').toUpperCase() })}</div>
                <div className="pp-foot-line">{t('plans.status_started', { date: started })}</div>
              </div>
            </div>
            <button type="button" className="pp-foot-btn" onClick={props.onDeactivate}>{t('plans.deactivate')}</button>
          </>
        ) : (
          <div className="ppx-start">
            <div className="ppx-start-label">{t('plans.preview_activate_label')}</div>
            <div className="ppx-start-row">
              <input type="date" className="pp-date" value={date} onChange={e => setDate(e.target.value)} aria-label={t('plans.set_start_date')} />
              <div className="rx-seg">
                <button type="button" className={pickSlot === 'main' ? 'is-on' : ''} onClick={() => setPickSlot('main')}>{t('plans.preview_slot_main')}</button>
                <button type="button" className={pickSlot === 'extra' ? 'is-on' : ''} onClick={() => setPickSlot('extra')}>{t('plans.preview_slot_extra')}</button>
              </div>
              <button type="button" className="pp-foot-btn pp-foot-btn--primary" disabled={!date} onClick={() => props.onStart(pickSlot, date)}>
                <Play size={15} />{t('plans.start_plan')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
