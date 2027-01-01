import { useEffect, useMemo, useRef, useState } from 'react';
import { profileStore } from '../../lib/profileStorage';
import type { DragProps } from './DayNoteItem';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, ArrowUpDown, Check, ChevronDown, ChevronLeft, ChevronRight, GripVertical, Moon,
  MoreHorizontal, Plus, Search, SlidersHorizontal, Trash2, X, Film, Activity, StickyNote } from 'lucide-react';
import { BuilderDay, BuilderNote, BuilderWeek, builderRhythms, createWeek, DAYS_PER_WEEK, dayEntries, dayFromEntries, EMPTY_NOTE_TAGS, newNoteKey, relayoutWeeks, slotsForWeek, dayIsFilled, withoutVideoAt } from '../../lib/builderModel';
import RhythmEditor from './RhythmEditor';
import ActivityBrowser from './ActivityBrowser';
import DayNoteItem from './DayNoteItem';
import { ActivityIcon } from '../../lib/activities';
import { addCategory, removeCategory, useCategories } from '../../lib/planCategories';
import { confirmDialog } from '../../lib/confirm';
import { EMPTY_LENGTH, isLengthActive, LengthRange, matchesLength, matchesQuery, matchesTags, videoSearchFields } from '../../lib/filters';
import LengthFilter from '../library/LengthFilter';
import { useMetaLabels } from '../../lib/labels';
import { INTENSITIES } from '../../lib/metadata';
import { useTagCatalog } from '../../lib/tagCatalog';
import { albumKeyForVideo, isExternalAlbumKey } from '../../lib/paths';
import { youtubeAlbumName } from '../../lib/youtubeFolders';
import { useIsMobile } from '../../lib/useIsMobile';
import { formatDuration, stripVideoExt, useVideoTags } from '../../lib/videoTags';
import YouTubeGlyph from '../icons/YouTubeGlyph';
import { CompletedBadge, TagRow } from '../library/LibraryCards';
import type { LibrarySort } from '../library/LibraryToolbar';
import { sortVideos } from '../../lib/videoSort';
import { inLibrary, Video } from '../../types/video';
import '../../styles/builder.css';
import { useRootFolderName } from '../../lib/rootFolder';

export interface PlanBuilderScreenProps {
  editing: boolean;
  onClose: () => void;

  name: string;
  onName: (value: string) => void;
  description: string;
  onDescription: (value: string) => void;
  categories: { value: string; label: string }[];
  category: string;
  onCategory: (value: string) => void;
  customCategory: string;
  onCustomCategory: (value: string) => void;

  /** false = follow the global pattern from Settings. */
  patternCustom: boolean;
  onPatternCustom: (value: boolean) => void;
  /** Edit the plan's rhythm as whole weeks that can each differ. */
  patternByWeek: boolean;
  onPatternByWeek: (value: boolean) => void;
  pattern: number[];
  onPattern: (next: number[]) => void;

  weeks: BuilderWeek[];
  onWeeks: (next: BuilderWeek[]) => void;
  currentWeek: number;
  onCurrentWeek: (index: number) => void;
  currentDay: number;
  onCurrentDay: (index: number) => void;

  videos: Video[];
  onToggleVideo: (videoId: string) => void;
  onAddFromYouTube?: () => void;

  saving: boolean;
  status: string;
  onSave: () => void;
}

type Tab = 'details' | 'schedule';

/**
 * The plan builder, full screen.
 *
 * Two tabs: Details (what the plan is) and Schedule (what's in it). The
 * schedule is a two-pane layout on desktop — days on the left, the library on
 * the right — because building a plan is picking videos over and over, and
 * having the library permanently open is the whole job. On a phone there is no
 * room for two panes, so the library becomes a sheet opened from the day you're
 * filling.
 */
const RHYTHM_NOTE_KEY = 'builderRhythmNoteHidden';

export default function PlanBuilderScreen(props: PlanBuilderScreenProps) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const catalog = useTagCatalog();
  const rootName = useRootFolderName();
  const isMobile = useIsMobile();
  const tagsFor = useVideoTags();

  const [tab, setTab] = useState<Tab>('details');
  const [weekMenu, setWeekMenu] = useState(false);
  // While true the custom category shows its text field; once you press Enter it
  // becomes a chip like the presets, and clicking that chip reopens the field.
  // Your own plan categories, and a new one being typed.
  const customCats = useCategories();
  const [typingCat, setTypingCat] = useState(false);
  const [catDraft, setCatDraft] = useState('');
  const pickCustom = (name: string | null) => {
    if (name) { props.onCategory('custom'); props.onCustomCategory(name); }
    else { props.onCategory(''); props.onCustomCategory(''); }
  };
  const commitCat = async () => {
    const name = catDraft.trim();
    setTypingCat(false);
    setCatDraft('');
    if (!name) return;
    // Typed a built-in one ("strength")? That's the one.
    const preset = props.categories.find(c => c.value !== 'custom' && c.label.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (preset) { props.onCategory(preset.value); return; }
    const saved = await addCategory(name);
    // A name that's a built-in one, or that couldn't be saved, is still this plan's own.
    pickCustom(saved?.name ?? name);
  };
  const dropCustom = async (cat: { name: string; plans: number }) => {
    if (cat.plans > 0) {
      const ok = await confirmDialog({
        title: t('categories.delete_title', { name: cat.name }),
        message: t('categories.delete_msg', { count: cat.plans }),
        confirmLabel: t('tags.delete'),
        danger: true,
      });
      if (!ok) return;
    }
    await removeCategory(cat.name);
    if (props.category === 'custom' && props.customCategory.trim() === cat.name) pickCustom(null);
  };
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sort, setSort] = useState<LibrarySort>('az');
  const [length, setLength] = useState<LengthRange>(EMPTY_LENGTH);
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [trainingType, setTrainingType] = useState<string[]>([]);
  const [bodyParts, setBodyParts] = useState<string[]>([]);
  const [themes, setThemes] = useState<string[]>([]);
  const [intensity, setIntensity] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  // Dragging an item (video, activity, placeholder) within the open week: where
  // it came from, and where it would land — a day and a place among its items.
  // The day under the pointer opens to show it, so a move between days is as
  // clear as one within a day.
  const [dragging, setDragging] = useState<{ day: number; at: number } | null>(null);
  const [dropAt, setDropAt] = useState<{ day: number; at: number } | null>(null);

  // The builder covers the Plans page but doesn't stop it scrolling: a swipe on
  // anything that can't scroll itself (or past the end of something that can)
  // would scroll the page underneath instead. Lock it while the builder is open.
  // Both elements: the page scrolls on <html>, and iPad Safari only honours the
  // lock there.
  useEffect(() => {
    const targets = [document.documentElement, document.body];
    const previous = targets.map(el => el.style.overflow);
    targets.forEach(el => { el.style.overflow = 'hidden'; });
    return () => targets.forEach((el, i) => { el.style.overflow = previous[i]; });
  }, []);

  const flash = (message: string) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => setToast(null), 1600);
  };

  // A week is one turn of the rhythm: its workout days are the slots, and the rest
  // days come from the rhythm between them. Slots per week follow the rhythm, so
  // changing it re-deals the workouts into weeks of the new size. A week-by-week
  // rhythm gives each builder week its own turn, so the sizes can differ.
  const byWeek = props.patternCustom && props.patternByWeek;
  const rhythms = builderRhythms(props.pattern, byWeek);
  const slotsFor = (index: number) => slotsForWeek(rhythms, index);
  const rhythmKey = `${byWeek ? 'w' : 'c'}${props.pattern.join('')}`;
  const slots = slotsFor(props.currentWeek);
  const cycle: ({ kind: 'work'; slot: number } | { kind: 'rest'; n: number })[] = (() => {
    const out: ({ kind: 'work'; slot: number } | { kind: 'rest'; n: number })[] = [];
    let slot = 0;
    rhythms[props.currentWeek % rhythms.length].forEach((isWork, i) => {
      if (isWork === 1) out.push({ kind: 'work', slot: slot++ });
      else out.push({ kind: 'rest', n: i + 1 });
    });
    // A rhythm with no workout day can't be laid out; show the slots plainly.
    return out.some(c => c.kind === 'work') ? out : [{ kind: 'work', slot: 0 }];
  })();

  useEffect(() => {
    if (!props.weeks.some((w, i) => w.days.length !== slotsFor(i))) return;
    const next = relayoutWeeks(props.weeks, slotsFor);
    props.onWeeks(next);
    const weekIndex = Math.min(props.currentWeek, next.length - 1);
    if (weekIndex !== props.currentWeek) props.onCurrentWeek(weekIndex);
    if (props.currentDay >= slotsFor(weekIndex)) props.onCurrentDay(slotsFor(weekIndex) - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rhythmKey, props.weeks]);

  const week = props.weeks[props.currentWeek];
  const day = week?.days[props.currentDay];
  const filledDays = props.weeks.reduce(
    (n, w) => n + w.days.filter(dayIsFilled).length, 0);

  const byId = useMemo(
    () => new Map(props.videos.map(v => [v.id, v])),
    [props.videos]
  );

  /** Folder chips: the album each video belongs to, most-used first. */
  const folders = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const video of props.videos.filter(inLibrary)) {
      const key = albumKeyForVideo(video);
      const label = isExternalAlbumKey(key)
        ? youtubeAlbumName(video, t)
        : key === '.' ? rootName : key;
      const entry = counts.get(key) || { label, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([key, v]) => ({ key, label: v.label }));
  }, [props.videos, t, rootName]);

  const filterCount = equipment.length + trainingType.length + bodyParts.length + themes.length + intensity.length + (isLengthActive(length) ? 1 : 0);

  const pickable = useMemo(() => {
    // Pick from your library; videos that are only here for a plan still show
    // in that plan's days (props.videos has them all), but aren't offered.
    const found = props.videos.filter(inLibrary).filter(video => {
    if (folder && albumKeyForVideo(video) !== folder) return false;
    if (!matchesQuery(videoSearchFields(video, labels), query)) return false;
    // OR inside a group, AND across groups.
    if (!matchesTags(video.equipment, equipment, 'any')) return false;
    if (!matchesTags(video.training_type, trainingType, 'any')) return false;
    if (!matchesTags(video.body_parts, bodyParts, 'any')) return false;
    if (!matchesTags(video.themes, themes, 'any')) return false;
    if (intensity.length > 0 && !intensity.includes(video.intensity || '')) return false;
    if (!matchesLength(video.duration_seconds, length)) return false;
    return true;
    });
    return sortVideos(found, sort);
  }, [props.videos, folder, query, equipment, trainingType, bodyParts, themes, intensity, length, sort, labels]);

  // The rhythm / placeholder explainer above the days: closed for good on this
  // device once read.
  const [rhythmNoteHidden, setRhythmNoteHidden] = useState(() => {
    try { return profileStore.get(RHYTHM_NOTE_KEY) === '1'; } catch { return false; }
  });
  const hideRhythmNote = () => {
    setRhythmNoteHidden(true);
    try { profileStore.set(RHYTHM_NOTE_KEY, '1'); } catch { /* memory only */ }
  };

  /** Change the open day. */
  const updateDay = (fn: (d: BuilderDay) => BuilderDay) => {
    props.onWeeks(props.weeks.map((w, wi) => wi !== props.currentWeek ? w : {
      ...w,
      days: w.days.map((d, di) => di !== props.currentDay ? d : fn(d)),
    }));
  };

  // The activity or placeholder just added: opened, ready to type.
  const [freshNote, setFreshNote] = useState<string | null>(null);
  // Which shelf the picker shows: videos, or activities and placeholders.
  const [shelf, setShelf] = useState<'videos' | 'activities'>('videos');

  const addNote = (entry: { type: 'activity' | 'placeholder'; activity?: string; label?: string; tags?: { trainingType: string[]; bodyParts: string[]; intensity: string | null } }) => {
    const key = newNoteKey();
    updateDay(d => ({
      ...d,
      notes: [...(d.notes || []), {
        key, type: entry.type, text: entry.label || '', activity: entry.activity,
        tags: { ...EMPTY_NOTE_TAGS, ...(entry.tags || {}) }, after: d.videoIds.length,
      }],
    }));
    setFreshNote(key);
    setPickerOpen(false);
    flash(t('plans.builder_added_to', { week: props.currentWeek + 1, day: props.currentDay + 1 }));
  };
  const updateNote = (key: string, next: BuilderNote) => updateDay(d => ({ ...d, notes: (d.notes || []).map(n => (n.key === key ? next : n)) }));
  const removeNote = (key: string) => updateDay(d => ({ ...d, notes: (d.notes || []).filter(n => n.key !== key) }));

  const toggleVideo = (video: Video) => {
    const inDay = day?.videoIds.includes(video.id);
    props.onToggleVideo(video.id);
    flash(inDay
      ? t('plans.builder_removed_from', { day: props.currentDay + 1 })
      : t('plans.builder_added_to', { week: props.currentWeek + 1, day: props.currentDay + 1 }));
  };

  const aimAt = (dayIndex: number, at: number) => {
    setDropAt(prev => (prev && prev.day === dayIndex && prev.at === at ? prev : { day: dayIndex, at }));
  };
  const endDrag = () => { setDragging(null); setDropAt(null); };

  /** Drop the dragged item where it's aimed: the same day (a reorder) or another day of the week. */
  const commitDrop = () => {
    const from = dragging;
    const to = dropAt;
    endDrag();
    if (!from || !to || !week) return;
    const source = dayEntries(week.days[from.day]);
    const [moved] = source.splice(from.at, 1);
    if (!moved) return;
    const days = [...week.days];
    if (from.day === to.day) {
      const at = to.at > from.at ? to.at - 1 : to.at;
      if (at === from.at) return;
      source.splice(at, 0, moved);
      days[from.day] = dayFromEntries(days[from.day], source);
    } else {
      // Videos, activities and placeholders move between days alike.
      const target = dayEntries(days[to.day]);
      target.splice(Math.min(to.at, target.length), 0, moved);
      days[from.day] = dayFromEntries(days[from.day], source);
      days[to.day] = dayFromEntries(days[to.day], target);
      props.onCurrentDay(to.day);
      flash(t('plans.builder_moved_to', { day: to.day + 1 }));
    }
    props.onWeeks(props.weeks.map((w, wi) => (wi === props.currentWeek ? { ...w, days } : w)));
  };

  /** What's being dragged, as it will look where it lands. */
  const entryPreview = (entry: ReturnType<typeof dayEntries>[number]) => {
    if (entry.kind === 'note') {
      return (
        <>
          <span className="pb-item-thumb pb-note-thumb">
            {entry.note.type === 'activity' ? <ActivityIcon activity={entry.note.activity} text={entry.note.text} size={18} /> : <StickyNote size={18} aria-hidden />}
          </span>
          <span className="pb-item-title rx-clamp-2">{entry.note.text}</span>
        </>
      );
    }
    const video = byId.get(entry.id);
    return (
      <>
        {video?.thumbnail_path
          ? <img className="pb-item-thumb" src={`/thumbnails/${video.thumbnail_path}`} alt="" />
          : <span className="pb-item-thumb" />}
        {/* A video that's gone from the library says so, instead of showing its internal id. */}
        <span className={`pb-item-title rx-clamp-2${video ? '' : ' pb-item-missing'}`}>{video ? stripVideoExt(video.filename) : t('plans.builder_missing_video')}</span>
      </>
    );
  };

  const addWeek = () => {
    props.onWeeks([...props.weeks, createWeek(props.weeks.length + 1, slotsFor(props.weeks.length))]);
    props.onCurrentWeek(props.weeks.length);
    props.onCurrentDay(0);
    setWeekMenu(false);
  };

  const removeWeek = () => {
    if (props.weeks.length <= 1) return;
    props.onWeeks(props.weeks.filter((_, i) => i !== props.currentWeek));
    props.onCurrentWeek(Math.max(0, props.currentWeek - 1));
    props.onCurrentDay(0);
    setWeekMenu(false);
  };

  // --- Pieces shared by the desktop panel and the mobile sheet ---------------

  // Which shelf the picker shows: a small two-way switch, like the page's own tabs.
  const shelfToggle = (
    <div className="rx-seg pb-shelf" role="tablist">
      <button type="button" role="tab" aria-selected={shelf === 'videos'} className={shelf === 'videos' ? 'is-on' : ''} onClick={() => setShelf('videos')}>
        <Film size={15} aria-hidden />{t('plans.builder_shelf_videos')}
      </button>
      <button type="button" role="tab" aria-selected={shelf === 'activities'} className={shelf === 'activities' ? 'is-on' : ''} onClick={() => setShelf('activities')}>
        <Activity size={15} aria-hidden />{t('plans.builder_shelf_activities')}
      </button>
    </div>
  );

  const pickerControls = (
    <>
      <div className="pb-pick-controls">
        <div className="lib-search pb-search">
          <Search size={17} className="lib-search-icon" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('plans.builder_search')}
            aria-label={t('plans.builder_search')}
          />
        </div>
        <button
          type="button"
          className={`pb-filter-btn${filterCount || filtersOpen ? ' is-on' : ''}`}
          onClick={() => setFiltersOpen(v => !v)}
        >
          <SlidersHorizontal size={16} />
          {filterCount ? `${t('library.filters')} · ${filterCount}` : t('library.filters')}
        </button>
        <div className="pb-sort" title={t('library.sort')}>
          <ArrowUpDown size={16} />
          <ChevronDown size={13} />
          <select value={sort} onChange={e => setSort(e.target.value as LibrarySort)} aria-label={t('library.sort')}>
            <option value="az">{t('library.sort_az')}</option>
            <option value="za">{t('library.sort_za')}</option>
            <option value="size">{t('library.sort_longest')}</option>
            <option value="small">{t('library.sort_shortest')}</option>
            <option value="done">{t('library.sort_most_done')}</option>
            <option value="undone">{t('library.sort_least_done')}</option>
            <option value="newest">{t('library.sort_newest')}</option>
            <option value="oldest">{t('library.sort_oldest')}</option>
          </select>
        </div>
      </div>

      {filtersOpen && (
        <div className="pb-filters">
          {([
            ['intensity', labels.sections.intensity, [...INTENSITIES].map(v => ({ value: v, label: labels.intensity(v) })), intensity, setIntensity],
            ['type', labels.sections.trainingType, catalog.trainingTypes.map(v => ({ value: v, label: labels.trainingType(v) })), trainingType, setTrainingType],
            ['body', labels.sections.bodyParts, catalog.bodyParts.map(v => ({ value: v, label: labels.bodyPart(v) })), bodyParts, setBodyParts],
            ['theme', labels.sections.themes, catalog.themes.map(v => ({ value: v, label: labels.theme(v) })), themes, setThemes],
            ['gear', labels.sections.equipment, catalog.equipment.map(id => ({ value: id, label: labels.equipment(id) })), equipment, setEquipment],
          ] as const).map(([cat, label, items, selected, setSelected]) => (
            <div key={cat} className="pb-filter-group">
              <div className="pb-filter-label">{label}</div>
              <div className="lib-chips">
                {items.map(item => {
                  const on = (selected as string[]).includes(item.value);
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className={`lib-chip lib-chip--${cat} pb-chip${on ? ' is-on' : ''}`}
                      onClick={() => (setSelected as (v: string[]) => void)(
                        on ? (selected as string[]).filter(x => x !== item.value)
                           : [...(selected as string[]), item.value])}
                    >
                      {on && <Check size={13} />}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="pb-filter-group">
            <div className="pb-filter-label">{t('library.length')}</div>
            <LengthFilter value={length} onChange={setLength} />
          </div>
          {filterCount > 0 && (
            <button
              type="button"
              className="pb-clear-filters"
              onClick={() => { setEquipment([]); setTrainingType([]); setBodyParts([]); setThemes([]); setIntensity([]); setLength(EMPTY_LENGTH); }}
            >
              {t('plans.builder_clear_filters')}
            </button>
          )}
        </div>
      )}

      <div className="pb-folders">
        {props.onAddFromYouTube && (
          <button type="button" className="pb-folder pb-folder--yt" onClick={props.onAddFromYouTube}>
            <YouTubeGlyph size={15} knockout="var(--t-surface)" />
            {t('library.add_from_youtube')}
          </button>
        )}
        <button type="button" className={`pb-folder${folder === '' ? ' is-on' : ''}`} onClick={() => setFolder('')}>
          {t('library.source_all')}
        </button>
        {folders.map(f => (
          <button
            key={f.key}
            type="button"
            className={`pb-folder${folder === f.key ? ' is-on' : ''}`}
            onClick={() => setFolder(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>
    </>
  );

  const pickerResults = (
    <div className="pb-pick-grid">
      {pickable.map(video => {
        const inDay = Boolean(day?.videoIds.includes(video.id));
        const duration = formatDuration(video.duration_seconds);
        return (
          <button
            type="button"
            key={video.id}
            className={`pb-pick${inDay ? ' is-in' : ''}`}
            onClick={() => toggleVideo(video)}
          >
            <span className="pb-pick-thumb rx-thumb">
              {video.thumbnail_path
                ? <img src={`/thumbnails/${video.thumbnail_path}`} alt="" loading="lazy" />
                : <span className="pb-pick-noimg" />}
              <span className="pb-pick-mark">{inDay ? <Check size={16} /> : <Plus size={16} />}</span>
              {duration && <span className="rx-dur">{duration}</span>}
              <CompletedBadge count={video.completed_count} />
            </span>
            <span className="pb-pick-title rx-clamp-2">{stripVideoExt(video.filename)}</span>
            <TagRow tags={tagsFor(video)} rows={1} />
          </button>
        );
      })}
      {pickable.length === 0 && (
        <div className="lib-empty pb-pick-empty">
          <div className="lib-empty-title">{t('library.no_videos_match')}</div>
          <div className="lib-empty-hint">{t('library.no_videos_match_hint')}</div>
        </div>
      )}
    </div>
  );

  const dayCard = (dayIndex: number) => {
    const d = week.days[dayIndex];
    const selected = dayIndex === props.currentDay;
    const first = d.videoIds.length ? byId.get(d.videoIds[0]) : null;
    const entries = dayEntries(d);
    // While dragging, the day under the pointer opens to show where the item lands.
    const isDrop = Boolean(dragging && dropAt?.day === dayIndex);
    const open = selected || isDrop;
    const moving = dragging ? dayEntries(week.days[dragging.day])[dragging.at] : null;
    const ghostAt = isDrop && moving && !(dragging!.day === dayIndex && (dropAt!.at === dragging!.at || dropAt!.at === dragging!.at + 1)) ? dropAt!.at : -1;
    const ghost = moving && (
      <div
        key="drop-ghost"
        className="pb-item pb-drop-ghost"
        onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
        onDrop={e => { e.preventDefault(); e.stopPropagation(); commitDrop(); }}
      >
        {entryPreview(moving)}
      </div>
    );
    return (
      <div
        key={dayIndex}
        className={`pb-day${open ? ' is-open' : ''}${isDrop ? ' is-drop' : ''}`}
        onDragOver={dragging ? e => { e.preventDefault(); if (dropAt?.day !== dayIndex) aimAt(dayIndex, entries.length); } : undefined}
        onDrop={dragging ? e => { e.preventDefault(); commitDrop(); } : undefined}
      >
        <button type="button" className="pb-day-head" onClick={() => props.onCurrentDay(dayIndex)}>
          <span className="pb-day-label">{t('plans.builder_day_n', { n: dayIndex + 1 })}</span>
          <span className="pb-day-preview">
            {selected ? '' : first ? stripVideoExt(first.filename) : d.notes?.[0]?.text.trim() ? d.notes[0].text.trim() : t('plans.builder_empty_day')}
          </span>
          {selected && isMobile && (
            <>
              <span
                role="button"
                tabIndex={0}
                className="pb-day-nav"
                aria-label={t('plans.builder_prev_day')}
                onClick={e => { e.stopPropagation(); if (props.currentDay > 0) props.onCurrentDay(props.currentDay - 1); }}
              >
                <ChevronLeft size={17} />
              </span>
              <span
                role="button"
                tabIndex={0}
                className="pb-day-nav"
                aria-label={t('plans.builder_next_day')}
                onClick={e => { e.stopPropagation(); if (props.currentDay < slots - 1) props.onCurrentDay(props.currentDay + 1); }}
              >
                <ChevronRight size={17} />
              </span>
            </>
          )}
          <span className={`pb-day-count${d.videoIds.length + (d.notes?.length || 0) ? ' has' : ''}`}>{d.videoIds.length + (d.notes?.length || 0)}</span>
        </button>

        {open && (
          <div className="pb-day-body">
            {entries.flatMap((entry, at) => {
              const isMoving = Boolean(dragging && dragging.day === dayIndex && dragging.at === at);
              const drag: DragProps = {
                draggable: true,
                onDragStart: e => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', '');
                  // After the browser has taken its picture of the row.
                  window.setTimeout(() => setDragging({ day: dayIndex, at }), 0);
                },
                onDragEnd: endDrag,
                onDragOver: e => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  aimAt(dayIndex, at + (e.clientY > r.top + r.height / 2 ? 1 : 0));
                },
                onDrop: e => { e.preventDefault(); e.stopPropagation(); commitDrop(); },
              };
              const before = at === ghostAt ? [ghost] : [];
              if (entry.kind === 'note') {
                return [...before, (
                  <DayNoteItem
                    key={entry.note.key}
                    note={entry.note}
                    startOpen={freshNote === entry.note.key}
                    onChange={next => updateNote(entry.note.key, next)}
                    onRemove={() => removeNote(entry.note.key)}
                    drag={drag}
                    moving={isMoving}
                  />
                )];
              }
              const { id, index } = entry;
              const video = byId.get(id);
              return [...before, (
                <div key={`${id}-${index}`} className={`pb-item${isMoving ? ' is-moving' : ''}`} {...drag}>
                  <GripVertical size={16} className="pb-grip" />
                  {video?.thumbnail_path
                    ? <img className="pb-item-thumb" src={`/thumbnails/${video.thumbnail_path}`} alt="" loading="lazy" />
                    : <span className="pb-item-thumb" />}
                  <span className={`pb-item-title rx-clamp-2${video ? '' : ' pb-item-missing'}`}>
                    {video ? stripVideoExt(video.filename) : t('plans.builder_missing_video')}
                  </span>
                  <button
                    type="button"
                    className="pb-item-remove"
                    aria-label={t('plans.builder_remove_video')}
                    onClick={() => updateDay(day => withoutVideoAt(day, index))}
                  >
                    <X size={17} />
                  </button>
                </div>
              )];
            })}
            {ghostAt === entries.length && ghost}

            {entries.length === 0 && !isDrop && !isMobile && (
              <div className="pb-day-empty">{t('plans.builder_no_videos_yet_desktop')}</div>
            )}

            {isMobile && (
              <button type="button" className="rx-btn rx-btn--primary pb-add-btn" onClick={() => setPickerOpen(true)}>
                <Plus size={17} />
                {t('plans.builder_add_videos')}
              </button>
            )}
            {/* On a phone the picker is a sheet: activities (swimming) and
                placeholders (videos to come) open it on their shelf. On a wide
                screen that shelf is always beside the days. */}
            {isMobile && (
              <button type="button" className="pb-daynote-link" onClick={() => { setShelf('activities'); setPickerOpen(true); }}>
                <Plus size={14} aria-hidden />
                {t('plans.builder_note_or_activity_add')}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return createPortal(
    <div className="pb">
      <div className="pb-bar">
        <button type="button" className="pb-close" aria-label={t('plans.builder_cancel')} onClick={props.onClose}>
          <X size={20} />
        </button>
        <div className="pb-bar-title">
          <div className="pb-eyebrow">
            {props.editing ? t('plans.builder_edit_plan') : t('plans.builder_new_plan')}
          </div>
          <div className="pb-name">{props.name || t('plans.builder_untitled')}</div>
        </div>

        {!isMobile && (
          <>
            <div className="rx-seg pb-tabs">
              <button type="button" className={tab === 'details' ? 'is-on' : ''} onClick={() => setTab('details')}>
                {t('plans.builder_tab_details')}
              </button>
              <button type="button" className={tab === 'schedule' ? 'is-on' : ''} onClick={() => setTab('schedule')}>
                {t('plans.builder_tab_schedule')}
              </button>
            </div>
            <div className="pb-summary">
              {`${t('plans.builder_summary_week', { count: props.weeks.length })} · ${t('plans.builder_summary_workout', { count: filledDays })}`}
            </div>
          </>
        )}

        <button
          type="button"
          className="rx-btn rx-btn--primary pb-save"
          onClick={props.onSave}
          disabled={props.saving || filledDays === 0}
        >
          {props.saving ? t('plans.builder_saving') : t('plans.builder_save')}
        </button>
      </div>

      {isMobile && (
        <div className="pb-mobile-tabs">
          <div className="rx-seg pb-tabs">
            <button type="button" className={tab === 'details' ? 'is-on' : ''} onClick={() => setTab('details')}>
              {t('plans.builder_tab_details')}
            </button>
            <button type="button" className={tab === 'schedule' ? 'is-on' : ''} onClick={() => setTab('schedule')}>
              {t('plans.builder_tab_schedule')}
            </button>
          </div>
          <div className="pb-summary">
            {`${t('plans.builder_summary_week', { count: props.weeks.length })} · ${t('plans.builder_summary_workout', { count: filledDays })}`}
          </div>
        </div>
      )}

      {tab === 'details' ? (
        <div className="pb-scroll">
          <div className="pb-details">
            <p className="pb-intro">{t('plans.builder_intro')}</p>

            <div>
              <div className="pb-label">{t('plans.builder_plan_name')}</div>
              <input
                className="pb-input"
                value={props.name}
                onChange={e => props.onName(e.target.value)}
                placeholder={t('plans.builder_plan_name')}
              />
            </div>

            <div>
              <div className="pb-label">{t('plans.builder_category')}</div>
              <div className="pb-cats">
                {props.categories.filter(cat => cat.value !== 'custom').map(cat => (
                  <button
                    key={cat.value}
                    type="button"
                    className={`pb-cat${props.category === cat.value ? ' is-on' : ''}`}
                    aria-pressed={props.category === cat.value}
                    onClick={() => props.onCategory(props.category === cat.value ? '' : cat.value)}
                  >
                    {cat.label}
                  </button>
                ))}
                {/* Your own categories: picked like the built-in ones, removed with ×. */}
                {customCats.map(cat => {
                  const on = props.category === 'custom' && props.customCategory.trim() === cat.name;
                  return (
                    <span key={cat.name} className={`pb-cat pb-cat--mine${on ? ' is-on' : ''}`}>
                      <button type="button" className="pb-cat-pick" aria-pressed={on} onClick={() => pickCustom(on ? null : cat.name)}>{cat.name}</button>
                      <button type="button" className="pb-cat-x" aria-label={t('categories.delete_title', { name: cat.name })} title={t('categories.delete_title', { name: cat.name })} onClick={() => void dropCustom(cat)}>
                        <X size={13} />
                      </button>
                    </span>
                  );
                })}
                {/* A new one is typed straight into a chip: Enter keeps it (and picks it), Esc lets it go. */}
                {typingCat ? (
                  <span className="pb-cat pb-cat--typing">
                    <input
                      autoFocus
                      value={catDraft}
                      maxLength={60}
                      size={Math.max(catDraft.length, 12)}
                      placeholder={t('categories.new_name')}
                      aria-label={t('categories.new_name')}
                      onChange={e => setCatDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); void commitCat(); }
                        if (e.key === 'Escape') { setTypingCat(false); setCatDraft(''); }
                      }}
                      onBlur={() => { if (catDraft.trim()) void commitCat(); else setTypingCat(false); }}
                    />
                    <button type="button" className="pb-cat-ok" aria-label={t('activities.add')} disabled={!catDraft.trim()} onMouseDown={e => e.preventDefault()} onClick={() => void commitCat()}>
                      <Check size={14} />
                    </button>
                  </span>
                ) : (
                  <button type="button" className="pb-cat pb-cat--new" onClick={() => { setTypingCat(true); setCatDraft(''); }}>
                    <Plus size={15} />{t('plans.category_new')}
                  </button>
                )}
              </div>
            </div>

            <RhythmEditor
              custom={props.patternCustom}
              onCustom={props.onPatternCustom}
              byWeek={props.patternByWeek}
              onByWeek={props.onPatternByWeek}
              pattern={props.pattern}
              onPattern={props.onPattern}
            />

            <div>
              <div className="pb-label">{t('plans.builder_description')}</div>
              <textarea
                className="pb-textarea"
                value={props.description}
                onChange={e => props.onDescription(e.target.value)}
                placeholder={t('plans.builder_description_placeholder')}
              />
              <div className="pb-hint">{t('plans.builder_description_hint')}</div>
            </div>

            <button type="button" className="pb-next" onClick={() => setTab('schedule')}>
              {t('plans.builder_next_schedule')}
              <ArrowRight size={17} />
            </button>
          </div>
        </div>
      ) : (
        <div className="pb-schedule">
          <div className="pb-days">
            <div className="pb-weeks">
              {props.weeks.map((w, i) => (
                <button
                  key={i}
                  type="button"
                  className={`pb-week${i === props.currentWeek ? ' is-on' : ''}`}
                  onClick={() => { props.onCurrentWeek(i); props.onCurrentDay(0); setWeekMenu(false); }}
                >
                  {t('plans.builder_week_n', { n: i + 1 })}
                  <span className="pb-week-count">
                    {w.days.filter(dayIsFilled).length}/{slotsFor(i)}
                  </span>
                </button>
              ))}
              <button type="button" className="pb-add-week" onClick={addWeek}>
                <Plus size={15} />
                {t('plans.builder_week')}
              </button>
              <div className="pb-weeks-spacer" />
              <button
                type="button"
                className="pb-week-menu"
                aria-label={t('plans.builder_week_options')}
                aria-expanded={weekMenu}
                onClick={() => setWeekMenu(v => !v)}
              >
                <MoreHorizontal size={18} />
              </button>
            </div>

            {weekMenu && (
              <div className="pb-week-actions">
                <button
                  type="button"
                  className="pb-remove-week"
                  disabled={props.weeks.length <= 1}
                  onClick={removeWeek}
                >
                  <Trash2 size={15} />
                  {props.weeks.length > 1
                    ? t('plans.builder_remove_week_n', { n: props.currentWeek + 1 })
                    : t('plans.builder_cant_remove_week')}
                </button>
              </div>
            )}

            {!rhythmNoteHidden && (
              <p className="pb-note pb-note--closable">
                <span>{t('plans.builder_empty_days_note')}</span>
                <button type="button" className="pb-note-close" aria-label={t('plans.builder_note_dismiss')} title={t('plans.builder_note_dismiss')} onClick={hideRhythmNote}>
                  <X size={14} />
                </button>
              </p>
            )}

            {isMobile && (
              <div className="pb-day-pills" style={{ ['--n' as string]: Math.min(cycle.length, DAYS_PER_WEEK) }}>
                {cycle.map((c, k) => c.kind === 'rest' ? (
                  <span key={`r${k}`} className="pb-day-pill is-rest" aria-label={t('plans.builder_rest_day')}>
                    <Moon size={15} />
                  </span>
                ) : (
                  <button
                    key={`w${c.slot}`}
                    type="button"
                    className={`pb-day-pill${c.slot === props.currentDay ? ' is-on' : ''}`}
                    onClick={() => props.onCurrentDay(c.slot)}
                  >
                    <span>{c.slot + 1}</span>
                    <span className={`pb-day-dot${week.days[c.slot] && dayIsFilled(week.days[c.slot]) ? ' has' : ''}`} />
                  </button>
                ))}
              </div>
            )}

            <div className="pb-day-list">
              {isMobile
                ? dayCard(props.currentDay)
                : cycle.map((c, k) => c.kind === 'rest' ? (
                  <div key={`r${k}`} className="pb-rest">
                    <Moon size={15} />
                    {t('plans.builder_rest_day')}
                  </div>
                ) : dayCard(c.slot))}
            </div>
          </div>

          {!isMobile && (
            <div className="pb-picker">
              <div className="pb-pick-head">
                <div className="pb-pick-title">
                  {t('plans.builder_add_to', { week: props.currentWeek + 1, day: props.currentDay + 1 })}
                </div>
                {shelfToggle}
              </div>
              {shelf === 'videos' ? (
                <>
                  {pickerControls}
                  <div className="pb-pick-scroll">{pickerResults}</div>
                </>
              ) : (
                <div className="pb-pick-scroll"><ActivityBrowser onAdd={addNote} /></div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mobile: the library as a sheet over the day you're filling. */}
      {isMobile && pickerOpen && tab === 'schedule' && (
        <>
          <div className="pb-sheet-backdrop" onClick={() => setPickerOpen(false)} />
          <div className="pb-sheet">
            <div className="pb-sheet-head">
              <div>
                <div className="pb-pick-title">
                  {t('plans.builder_add_to', { week: props.currentWeek + 1, day: props.currentDay + 1 })}
                </div>
                <div className="pb-pick-sub">
                  {t('plans.builder_n_in_day', { count: day?.videoIds.length || 0 })}
                </div>
              </div>
              <button type="button" className="rx-btn rx-btn--primary pb-done" onClick={() => setPickerOpen(false)}>
                {t('plans.builder_done')}
              </button>
            </div>
            <div className="pb-sheet-controls">
              {shelfToggle}
              {shelf === 'videos' && pickerControls}
            </div>
            <div className="pb-pick-scroll">{shelf === 'videos' ? pickerResults : <ActivityBrowser onAdd={addNote} />}</div>
          </div>
        </>
      )}

      {(toast || props.status) && <div className="pb-toast">{toast || props.status}</div>}
    </div>,
    document.body
  );
}
