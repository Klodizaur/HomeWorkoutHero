import { CSSProperties, PointerEvent, useState } from 'react';
import { mixColour } from '../../lib/mixColours';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Moon, NotebookPen, Pencil, Smile, Trash2, Trophy, X } from 'lucide-react';
import { Mood, MoodBadge, MoodFace, MoodPicker, useMoodLabel } from '../mood/Mood';
import { useMetaLabels } from '../../lib/labels';
import { Video } from '../../types/video';
import { TagRow } from '../library/LibraryCards';
import { PlanMenu } from '../plans/PlanCards';
import '../../styles/plans.css';
import { findLoggedVideo, LogEntry, LogGroup, FinishedPlan, PlanProgress, entryTags, stripExt } from './logModel';

/* --- Stats ------------------------------------------------------------------------- */

export interface Stat { value: string; label: string }

/** A plain grid with 1px accent dividers between cells — no outer border, no background. */
export function StatsBand({ stats }: { stats: Stat[] }) {
  return (
    <div className="lg-stats">
      {stats.map(s => (
        <div key={s.label} className="lg-stat">
          <div className="lg-stat-value">{s.value}</div>
          <div className="lg-stat-label">{s.label}</div>
        </div>
      ))}
    </div>
  );
}

/* --- Activity calendar -------------------------------------------------------------- */

interface CalendarProps {
  cells: (string | null)[];
  monthLabel: string;
  activeDays: number;
  today: string;
  selectedDate: string | null;
  countFor: (date: string) => number;
  /** The mood logged that day, shown as a small face in the corner. */
  moodFor: (date: string) => { before: Mood | null; after: Mood | null } | null;
  onPick: (date: string) => void;
  onMonth: (delta: number) => void;
  /** False once the month on screen is the current one: there's nothing to look at later. */
  canGoNext: boolean;
}

/** The month as flat squares: any day with a workout is one orange, however many it had. */
export function ActivityCalendar({ cells, monthLabel, activeDays, today, selectedDate, countFor, moodFor, onPick, onMonth, canGoNext }: CalendarProps) {
  const { t } = useTranslation();
  const dows = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(k => t(`calendar.${k}`).charAt(0).toUpperCase());

  return (
    <div className="lg-cal">
      <div className="lg-cal-head">
        <div className="lg-cal-title">
          <div className="lg-eyebrow">{monthLabel}</div>
          <div className="lg-cal-count">{t('profile.active_days_count', { count: activeDays })}</div>
        </div>
        <button type="button" className="lg-circle" aria-label={t('profile.prev_month')} onClick={() => onMonth(-1)}><ChevronLeft size={16} /></button>
        <button type="button" className="lg-circle" aria-label={t('profile.next_month')} disabled={!canGoNext} onClick={() => onMonth(1)}><ChevronRight size={16} /></button>
      </div>

      <div className="lg-heat">
        {dows.map((d, i) => <div key={i} className="lg-heat-dow">{d}</div>)}
        {cells.map((date, i) => {
          if (!date) return <div key={i} className="lg-heat-pad" />;
          const n = countFor(date);
          const future = date > today;
          const cls = `lg-day${n > 0 ? ' is-active' : ''}${future ? ' is-future' : ''}${date === today ? ' is-today' : ''}${date === selectedDate ? ' is-sel' : ''}`;
          const mood = n > 0 ? moodFor(date) : null;
          return (
            <button key={i} type="button" className={cls} disabled={n === 0} onClick={() => onPick(date)} aria-pressed={date === selectedDate}>
              {mood?.after && <MoodBadge mood={mood.after} size={14} className="lg-day-mood" />}
              {Number(date.slice(8))}
            </button>
          );
        })}
      </div>

      <div className="lg-legend">
        <span><i className="lg-legend-on" />{t('profile.you_moved')}</span>
        <span><i className="lg-legend-today" />{t('calendar.today')}</span>
      </div>
    </div>
  );
}

/* --- Journal ------------------------------------------------------------------------- */

interface GroupProps {
  group: LogGroup;
  date: string;
  videosById: Map<string, Video>;
  onSaveNote: (ids: string[], notes: string) => Promise<void>;
  onSaveMood: (ids: string[], mood: { moodBefore?: Mood | null; moodAfter?: Mood | null }) => Promise<unknown>;
  /** False when the profile switched mood tracking off: nothing about mood shows. */
  showMood: boolean;
  onSaveDate: (ids: string[], date: string) => Promise<void>;
  /** Set (or clear, with null) the length of the group's entries without a video. */
  onSaveDuration: (ids: string[], minutes: number | null) => Promise<void>;
  onDelete: (group: LogGroup) => void;
  onEditVideo: (video: Video) => void;
}

/** One logged workout: its videos, the note, and the quiet text actions. */
export function JournalGroup({ group, date, videosById, onSaveNote, onSaveMood, showMood, onSaveDate, onSaveDuration, onDelete, onEditVideo }: GroupProps) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const ids = group.entries.map(e => e.id);
  const [mode, setMode] = useState<'view' | 'note' | 'date' | 'mood' | 'duration'>('view');
  const moodLabel = useMoodLabel();
  const hasMood = showMood && Boolean(group.moodBefore || group.moodAfter);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const finish = async (run: () => Promise<void>) => {
    setBusy(true);
    try { await run(); } finally { setBusy(false); setMode('view'); }
  };

  // The tags and title come from each logged video; a manual entry with no video
  // shows the name it was logged under instead.
  const rows: { key: string; entry: LogEntry; title: string }[] = group.entries.map((entry, i) => ({
    key: entry.id,
    entry,
    // An activity or placeholder ticked on its own carries its own name.
    title: entry.videoFilename ? stripExt(entry.videoFilename)
      : entry.videoId && !entry.videoFilename && entry.workoutName ? entry.workoutName
      : group.nameLines[i] || group.nameLines[0] || t('profile.untitled_workout'),
  }));

  // Entries without a video have no runtime of their own: their length is typed.
  const untimedIds = group.entries.filter(e => !e.videoId).map(e => e.id);
  const typedMinutes = (() => {
    const secs = group.entries.find(e => !e.videoId && e.durationSeconds)?.durationSeconds;
    return secs ? Math.round(secs / 60) : null;
  })();

  const editable = rows.flatMap(({ entry, title }) => {
    const video = findLoggedVideo(videosById, entry);
    return video ? [{ video, title }] : [];
  });

  return (
    <div className="lg-group">
      {mode === 'view' && (
        <PlanMenu
          className="lg-menu"
          items={[
            { label: group.notes ? t('profile.notes_edit') : t('profile.notes_add'), icon: <NotebookPen size={16} />, run: () => { setDraft(group.notes); setMode('note'); } },
            ...(showMood ? [{ label: hasMood ? t('mood.edit') : t('mood.add'), icon: <Smile size={16} />, run: () => setMode('mood') }] : []),
            { label: t('profile.edit_date'), icon: <CalendarDays size={16} />, run: () => { setDraft(date); setMode('date'); } },
            ...(untimedIds.length > 0 ? [{
              label: typedMinutes ? t('profile.duration_edit') : t('profile.duration_add'),
              icon: <Clock size={16} />,
              run: () => { setDraft(typedMinutes ? String(typedMinutes) : ''); setMode('duration'); },
            }] : []),
            // One entry per video: a workout logged from several videos edits each on its own.
            ...editable.map(({ video, title }) => ({
              label: editable.length > 1 ? `${t('profile.edit_video')} · ${title}` : t('profile.edit_video'),
              icon: <Pencil size={16} />,
              run: () => onEditVideo(video),
            })),
            { label: t('profile.delete_entry'), icon: <Trash2 size={16} />, danger: true, run: () => onDelete(group) },
          ]}
        />
      )}
      {rows.map(({ key, entry, title }, i) => {
        return (
          <div key={key} className="lg-item">
            <div className="lg-thumb">{entry.thumbnail ? <img src={`/thumbnails/${entry.thumbnail}`} alt="" loading="lazy" /> : null}</div>
            <div className="lg-item-body">
              {i === 0 && group.planName && <span className="lg-plan">{group.planName}</span>}
              <div className="lg-item-title">
                {title}
                {!entry.videoId && entry.durationSeconds ? (
                  <span className="lg-min">{t('profile.minutes_short', { count: Math.round(entry.durationSeconds / 60) })}</span>
                ) : null}
                {entry.loopCount && entry.loopCount > 1 && (
                  <span className="lg-loop" title={t('profile.loop_badge_aria', { count: entry.loopCount })}>{entry.loopCount}×</span>
                )}
              </div>
              <TagRow tags={entryTags(entry, labels)} rows={2} />
            </div>
          </div>
        );
      })}

      {mode === 'note' ? (
        <div className="lg-edit">
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder={t('profile.notes_placeholder')}
            maxLength={2000}
            rows={3}
            autoFocus
          />
          <div className="lg-edit-actions">
            <button type="button" className="is-primary" disabled={busy} onClick={() => finish(() => onSaveNote(ids, draft))}>{t('profile.save_note')}</button>
            <button type="button" disabled={busy} onClick={() => setMode('view')}>{t('profile.cancel')}</button>
          </div>
        </div>
      ) : mode === 'mood' ? (
        <div className="lg-edit lg-edit--mood">
          <div className="mood-row">
            <span className="mood-row-label">{t('mood.before')}</span>
            <MoodPicker size="sm" label={t('mood.before')} value={group.moodBefore} disabled={busy}
              onChange={m => { setBusy(true); onSaveMood(ids, { moodBefore: m }).finally(() => setBusy(false)); }} />
          </div>
          <div className="mood-row">
            <span className="mood-row-label">{t('mood.after')}</span>
            <MoodPicker size="sm" label={t('mood.after')} value={group.moodAfter} disabled={busy}
              onChange={m => { setBusy(true); onSaveMood(ids, { moodAfter: m }).finally(() => setBusy(false)); }} />
          </div>
          <div className="lg-edit-actions">
            <button type="button" className="is-primary" onClick={() => setMode('view')}>{t('mood.done')}</button>
          </div>
        </div>
      ) : mode === 'duration' ? (
        <div className="lg-edit lg-edit--duration">
          <label className="lg-min-field">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              value={draft}
              autoFocus
              aria-label={t('profile.duration_label')}
              placeholder="45"
              onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
              onKeyDown={e => { if (e.key === 'Enter' && !busy) finish(() => onSaveDuration(untimedIds, draft ? Number(draft) : null)); }}
            />
            <span>{t('profile.add.minutes')}</span>
          </label>
          <div className="lg-edit-actions">
            <button type="button" className="is-primary" disabled={busy} onClick={() => finish(() => onSaveDuration(untimedIds, draft ? Number(draft) : null))}>{t('profile.save')}</button>
            {typedMinutes ? <button type="button" disabled={busy} onClick={() => finish(() => onSaveDuration(untimedIds, null))}>{t('profile.duration_clear')}</button> : null}
            <button type="button" disabled={busy} onClick={() => setMode('view')}>{t('profile.cancel')}</button>
          </div>
        </div>
      ) : mode === 'date' ? (
        <div className="lg-edit lg-edit--date">
          <input type="date" value={draft} onChange={e => setDraft(e.target.value)} />
          <div className="lg-edit-actions">
            <button type="button" className="is-primary" disabled={busy || !draft} onClick={() => finish(() => onSaveDate(ids, draft))}>{t('profile.save')}</button>
            <button type="button" disabled={busy} onClick={() => setMode('view')}>{t('profile.cancel')}</button>
          </div>
        </div>
      ) : (
        <>
          {hasMood && (
            <button type="button" className="lg-mood" onClick={() => setMode('mood')} title={t('mood.edit')}>
              {([['before', group.moodBefore], ['after', group.moodAfter]] as const).map(([side, level]) => level && (
                <span key={side} className="lg-mood-part">
                  <span className="lg-mood-label">{t(`mood.${side}`)}</span>
                  <MoodFace level={level} size={18} />
                  {moodLabel(level)}
                </span>
              ))}
            </button>
          )}
          {group.notes && <div className="lg-note">{group.notes}</div>}
        </>
      )}
    </div>
  );
}

/** "3 rest days" between two active days. */
export function RestGap({ days }: { days: number }) {
  const { t } = useTranslation();
  return (
    <div className="lg-gap"><Moon size={13} />{t('profile.rest_days', { count: days })}</div>
  );
}

/* --- What you trained ------------------------------------------------------------------ */

export interface Segment { label: string; value: number }


/**
 * The shares as a ring, every one of them with its name and number beside it. Pointing at
 * a slice or its name (or tapping it) lights it up and puts it in the middle.
 */
function MixPie({ segments, dimension, total }: { segments: Segment[]; dimension: string; total: number }) {
  const { t } = useTranslation();
  const [pointed, setPointed] = useState<string | null>(null);
  const sum = segments.reduce((a, s) => a + s.value, 0);
  const slices = segments.map((s, i) => ({ ...s, key: s.label, shade: mixColour(i) }));
  const lit = slices.find(s => s.key === pointed);

  let acc = 0;
  const arcs = slices.map(s => {
    const from = (acc / sum) * 100;
    acc += s.value;
    return { ...s, from, to: (acc / sum) * 100 };
  });
  const stops = arcs.map(s => {
    // A hair of space after each slice, so neighbours never run together.
    const end = arcs.length > 1 ? s.to - Math.min(0.9, (s.to - s.from) * 0.3) : s.to;
    const shade = lit && lit.key !== s.key ? `color-mix(in srgb, ${s.shade} 22%, transparent)` : s.shade;
    return `${shade} ${s.from}% ${end}%, transparent ${end}% ${s.to}%`;
  }).join(', ');

  /** The slice under the pointer, from its angle around the middle. */
  const sliceAt = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
    const far = Math.hypot(x, y) / (box.width / 2);
    if (far > 1 || far < 0.5) return null;
    const turn = ((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) * 100;
    return arcs.find(s => turn >= s.from && turn < s.to)?.key ?? null;
  };

  return (
    <div className="lg-pie" data-dim={dimension} onPointerLeave={() => setPointed(null)}>
      <div className="lg-pie-ring" onPointerMove={e => setPointed(sliceAt(e))} onPointerDown={e => setPointed(sliceAt(e))}>
        <div className="lg-pie-arc" style={{ background: `conic-gradient(${stops})` }} />
        <div className="lg-pie-hole">
          <strong>{lit ? `${Math.round((lit.value / sum) * 100)}%` : total}</strong>
          <span>{lit ? lit.label : t('profile.total')}</span>
        </div>
      </div>
      <div className="lg-legend-list">
        {slices.map(s => (
          <button
            key={s.key}
            type="button"
            className={lit ? (lit.key === s.key ? 'is-lit' : 'is-dim') : ''}
            onPointerEnter={() => setPointed(s.key)}
            onFocus={() => setPointed(s.key)}
            onBlur={() => setPointed(null)}
            onClick={() => setPointed(s.key)}
          >
            <i style={{ background: s.shade }} />
            <span>{s.label}</span>
            <b>{s.value}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

/** One dimension's shares, in that dimension's own family of colours (styles/log.css). */
export function MixChart({ segments, dimension, chart, total }: { segments: Segment[]; dimension: string; chart: 'bars' | 'pie'; total: number }) {
  const { t } = useTranslation();
  const max = segments.reduce((m, s) => Math.max(m, s.value), 0);

  if (max === 0) return <p className="lg-empty">{t('profile.no_tagged')}</p>;
  if (chart === 'pie') return <MixPie segments={segments} dimension={dimension} total={total} />;

  return (
    <div className="lg-bars" data-dim={dimension}>
      {segments.map((s, i) => (
        <div key={s.label} className="lg-bar-row lg-shade" style={{ '--lg-c': mixColour(i) } as CSSProperties}>
          <div className="lg-bar">
            <span className="lg-bar-fill" style={{ width: `${(s.value / max) * 100}%` }} />
            {/* Two copies of the label: the ink one over the empty track, and one in the
                fill's own contrasting colour clipped to the fill, so the text reads on
                both halves wherever the bar happens to end. */}
            <span className="lg-bar-label">{s.label}</span>
            <span
              className="lg-bar-label lg-bar-label--fill"
              aria-hidden="true"
              style={{ clipPath: `inset(0 ${100 - (s.value / max) * 100}% 0 0)` }}
            >
              {s.label}
            </span>
          </div>
          <b>{s.value}</b>
        </div>
      ))}
    </div>
  );
}

/* --- Plans ----------------------------------------------------------------------------- */

export type CloudKind = 'type' | 'body' | 'gear' | 'folder';
export interface CloudItem { key: string; label: string; value: number; kind: CloudKind }

const CLOUD_KINDS: CloudKind[] = ['type', 'body', 'gear', 'folder'];

/** Most words the cloud shows; past this it stops reading as a cloud. */
const CLOUD_MAX = 40;

/**
 * Workout types, body parts, equipment and folders as a word cloud: the more
 * workouts with one, the bigger it's drawn. Alphabetical, the way a cloud is
 * read. Each word is a chip in the colours that kind of tag has everywhere
 * else in the app, so the kinds tell apart at a glance; folders are plain.
 * Size goes by the square root of the count so one favourite doesn't shrink
 * everything else to nothing.
 */
export function TagCloud({ items }: { items: CloudItem[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return <p className="lg-empty">{t('profile.cloud_empty')}</p>;

  const shown = [...items].sort((a, b) => b.value - a.value).slice(0, CLOUD_MAX)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
  const max = shown.reduce((m, i) => Math.max(m, i.value), 1);
  const size = (value: number) => Math.round(13 + Math.sqrt(value / max) * 17);

  return (
    <>
      <ul className="lg-cloud">
        {shown.map(item => {
          const title = `${item.label} · ${t('profile.cloud_count', { count: item.value })}`;
          return (
            <li key={item.key} className={`lg-cloud-word lg-cloud-word--${item.kind}`} style={{ fontSize: size(item.value) }} title={title} aria-label={title}>
              {item.label}
            </li>
          );
        })}
      </ul>
      <div className="lg-cloud-legend">
        {CLOUD_KINDS.filter(kind => shown.some(i => i.kind === kind)).map(kind => (
          <span key={kind}><i className={`lg-cloud-key lg-cloud-word--${kind}`} />{t(`profile.cloud_${kind}`)}</span>
        ))}
      </div>
    </>
  );
}

export function PlansPanel({ started, finished, onForget }: { started: PlanProgress[]; finished: FinishedPlan[]; onForget: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  if (started.length === 0 && finished.length === 0) return null;

  return (
    <div className="lg-plans">
      <h2>{t('profile.plans_heading')}</h2>
      {started.map(plan => {
        const pct = plan.totalWorkouts ? Math.round((plan.completedWorkouts / plan.totalWorkouts) * 100) : 0;
        return (
          <div key={plan.id} className="lg-plan-row">
            <div className="lg-ring" style={{ background: `conic-gradient(var(--t-accent) 0 ${pct}%, var(--t-tint) ${pct}% 100%)` }}>
              <span>{plan.completedWorkouts}/{plan.totalWorkouts}</span>
            </div>
            <div className="lg-plan-text">
              <div className="lg-plan-name">{plan.name}</div>
              <div className="lg-plan-sub">
                {plan.slot ? `${t(plan.slot === 'extra' ? 'plans.slot_extra' : 'plans.slot_main')} · ` : ''}{t('profile.in_progress')}
              </div>
            </div>
          </div>
        );
      })}
      {finished.map(plan => (
        <div key={plan.id} className="lg-plan-row">
          <div className="lg-trophy"><Trophy size={20} /></div>
          <div className="lg-plan-text">
            <div className="lg-plan-name">{plan.planName}</div>
            <div className="lg-plan-sub">
              {t('profile.plans_finished_on', {
                date: new Date(plan.finishedOn + 'T00:00:00').toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }),
              })}
              {plan.daysTaken ? ` · ${t('profile.plans_took_days', { count: plan.daysTaken })}` : ''}
              {plan.workoutCount ? ` · ${t('plans.workout_count', { count: plan.workoutCount })}` : ''}
            </div>
          </div>
          <button type="button" className="lg-icon-quiet" title={t('profile.plans_forget')} aria-label={t('profile.plans_forget')} onClick={() => onForget(plan.id)}>
            <X size={15} />
          </button>
        </div>
      ))}
      <p className="lg-plans-note">{t('profile.plans_hint')}</p>
    </div>
  );
}
