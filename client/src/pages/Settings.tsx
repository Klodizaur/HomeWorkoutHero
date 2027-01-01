import { applyTheme } from '../lib/theme';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useScanStatus } from '../lib/scanStatus';
import {
  Check, CircleCheck, Dumbbell, Folder, FolderX, Info, Languages, Loader, MonitorSmartphone, Minus, Moon, Palette, Plus, RefreshCw, Sparkles, Users, X,
} from 'lucide-react';
import AiSettingsSection from '../components/ai/AiSettingsSection';
import { applyGlass } from '../lib/glass';
import FlagIcon from '../components/icons/FlagIcon';
import { isTv } from '../lib/tv';
import DevicesSection, { sharingBridge } from '../components/DevicesSection';
import ProfilesSection from '../components/profiles/ProfilesSection';
import { useProfiles } from '../components/profiles/ProfileGate';
import { avatarUrl, BackupInfo, BackupPrefs, getMyBackup, saveMyBackup, updateMyProfile, uploadMyPicture } from '../lib/profiles';
import BackupSection from '../components/profiles/BackupSection';
import CustomTagsSection from '../components/CustomTagsSection';
import ActivitiesSection from '../components/ActivitiesSection';
import CategoriesSection from '../components/CategoriesSection';
import { PictureError, squarePicture } from '../lib/imageResize';
import { announceSettingsSaved } from '../lib/settingsEvents';
import { THEMES } from '../lib/themes';
import { guideUrl, SUPPORT_EMAIL } from '../lib/links';
import '../styles/settings.css';

/**
 * Settings tabs, in the order they're shown.
 *
 * Workouts leads because it holds the things a new install has to set before
 * anything works — where the videos are, and the training pattern.
 */
const SETTINGS_TABS = [
  { id: 'workouts', Icon: Dumbbell },
  { id: 'appearance', Icon: Palette },
  { id: 'language', Icon: Languages },
  { id: 'profiles', Icon: Users },
  { id: 'ai', Icon: Sparkles },
  // Desktop app only: filtered out below anywhere else (see DevicesSection).
  { id: 'devices', Icon: MonitorSmartphone },
  { id: 'about', Icon: Info },
] as const;
type SettingsTab = typeof SETTINGS_TABS[number]['id'];

/** The calendar views a person can open by default. Older installs stored 'list' or 'slider'; both read as Grid. */
const LAYOUTS = ['tape', 'week', 'grid'] as const;
type Layout = typeof LAYOUTS[number];
const asLayout = (value: string): Layout => (value === 'tape' || value === 'week' ? value : 'grid');

const MAX_CYCLE = 14;

const AUTO_SCANS = ['off', 'startup', 'hourly'] as const;
type AutoScan = typeof AUTO_SCANS[number];
const asAutoScan = (value: unknown): AutoScan =>
  (AUTO_SCANS as readonly unknown[]).includes(value) ? (value as AutoScan) : 'off';

type ScanProgress = {
  active: boolean;
  phase: 'idle' | 'discovering' | 'processing' | 'done';
  processed: number;
  total: number;
  currentFile: string;
};

/** What the shared Save button writes. */
interface Saved {
  pattern: number[];
  excludePaths: string[];
  theme: string;
  calendarView: Layout;
}

export default function Settings() {
  const { t, i18n } = useTranslation();
  const [directory, setDirectory] = useState('');
  const [pattern, setPattern] = useState<number[]>([1, 1, 1, 1, 1, 0]);
  const [excludePaths, setExcludePaths] = useState<string[]>([]);
  const [newExclude, setNewExclude] = useState('');
  const [theme, setTheme] = useState('midnight');
  const [calendarView, setCalendarView] = useState<Layout>('grid');
  // Mood prompts on/off. Saved the moment it's flipped, like the language; off
  // only hides mood everywhere, it never deletes what was logged.
  const [moodTracking, setMoodTracking] = useState<boolean | null>(null);
  // The Free plans strip on the Plans page; closing it there turns this off.
  const [freePlansShown, setFreePlansShown] = useState<boolean | null>(null);
  // See-through boxes on top of the theme. Saved the moment it's flipped.
  const [glass, setGlass] = useState<boolean | null>(null);
  const [glassMotion, setGlassMotion] = useState(false);
  // The desktop app's daily reminder (desktop/main.js asks the server what's due).
  const [reminders, setReminders] = useState<boolean | null>(null);
  const [reminderTime, setReminderTime] = useState('18:00');
  const [reminderTested, setReminderTested] = useState(false);
  const canRemind = Boolean(window.myFitnessPlan?.reminders);
  useEffect(() => {
    fetch('/api/settings').then(r => r.json()).then(d => {
      setMoodTracking(d?.mood_tracking !== false);
      setFreePlansShown(d?.free_plans_hidden !== true);
      setGlass(d?.glass === true);
      setGlassMotion(d?.glass_motion === true);
      setReminders(d?.reminders !== false);
      if (typeof d?.reminder_time === 'string') setReminderTime(d.reminder_time);
    }).catch(() => {});
  }, []);
  // When the library folder is scanned without pressing Scan. Saved the moment
  // it's picked, like mood tracking.
  const [autoScan, setAutoScan] = useState<AutoScan | null>(null);
  useEffect(() => {
    fetch('/api/settings').then(r => r.json()).then(d => setAutoScan(asAutoScan(d?.auto_scan))).catch(() => {});
  }, []);
  const changeAutoScan = async (mode: AutoScan) => {
    const prev = autoScan;
    setAutoScan(mode);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_scan: mode }),
      });
      if (!res.ok) throw new Error('failed');
    } catch {
      setAutoScan(prev);
      flash(t('settings.failed_save'));
    }
  };

  // The Library's "Choose folder" lands here with the folder field in view.
  const folderInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('focus') !== 'folder') return;
    const timer = window.setTimeout(() => {
      folderInput.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      folderInput.current?.focus({ preventScroll: true });
    }, 150);
    return () => window.clearTimeout(timer);
  }, []);

  const saveReminder = async (patch: { reminders?: boolean; reminder_time?: string }) => {
    try {
      const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error('failed');
      return true;
    } catch {
      flash(t('settings.failed_save'));
      return false;
    }
  };
  const changeReminders = async (on: boolean) => {
    const prev = reminders;
    setReminders(on);
    if (!(await saveReminder({ reminders: on }))) setReminders(prev);
  };
  const changeReminderTime = (time: string) => {
    if (!/^\d{2}:\d{2}$/.test(time)) return;
    setReminderTime(time);
    saveReminder({ reminder_time: time });
  };
  const testReminder = async () => {
    await window.myFitnessPlan?.reminders?.test(reminderTime);
    setReminderTested(true);
  };

  const changeFreePlansShown = async (on: boolean) => {
    const prev = freePlansShown;
    setFreePlansShown(on);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ free_plans_hidden: !on }),
      });
      if (!res.ok) throw new Error('failed');
    } catch {
      setFreePlansShown(prev);
      flash(t('settings.failed_save'));
    }
  };

  const changeGlass = async (on: boolean, motion: boolean) => {
    const prev = [glass === true, glassMotion] as const;
    const show = (g: boolean, m: boolean) => { setGlass(g); setGlassMotion(m); applyGlass(g, m); };
    show(on, motion);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ glass: on, glass_motion: motion }),
      });
      if (!res.ok) throw new Error('failed');
    } catch {
      show(...prev);
      flash(t('settings.failed_save'));
    }
  };

  const changeMoodTracking = async (on: boolean) => {
    const prev = moodTracking;
    setMoodTracking(on);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood_tracking: on }),
      });
      if (!res.ok) throw new Error('failed');
    } catch {
      setMoodTracking(prev);
      flash(t('settings.failed_save'));
    }
  };
  const [saved, setSaved] = useState<Saved | null>(null);
  // Sharing can only be switched from the desktop app, so Devices exists only there.
  const canShare = sharingBridge() !== null;
  const tabs = SETTINGS_TABS.filter(({ id }) => id !== 'devices' || canShare);
  // The desktop app reopens here (?tab=devices) after switching sharing restarts it.
  // Reopened on a tab by ?tab=… (the desktop app after a sharing restart, the
  // profile switcher's "Manage profiles").
  const [tab, setTab] = useState<SettingsTab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (asked === 'devices') return canShare ? 'devices' : 'workouts';
    return asked === 'profiles' ? 'profiles' : 'workouts';
  });
  const [scanNote, setScanNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [appVersion, setAppVersion] = useState('');
  const canBrowseFolders = typeof window !== 'undefined' && !!window.myFitnessPlan?.pickDirectory;

  useEffect(() => {
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => {
        const next: Saved = {
          pattern: Array.isArray(data.workout_pattern) && data.workout_pattern.length ? data.workout_pattern : [1, 1, 1, 1, 1, 0],
          excludePaths: Array.isArray(data.exclude_paths) ? data.exclude_paths : [],
          theme: data.theme || 'midnight',
          calendarView: asLayout(data.calendar_view || ''),
        };
        if (data.video_directory) setDirectory(data.video_directory);
        setPattern(next.pattern);
        setExcludePaths(next.excludePaths);
        setTheme(next.theme);
        setCalendarView(next.calendarView);
        setSaved(next);
      });
  }, []);

  useEffect(() => {
    fetch('/api/version')
      .then(res => res.json())
      .then(data => { if (data.version) setAppVersion(data.version); })
      .catch(() => {});
    return () => window.clearTimeout(toastTimer.current);
  }, []);

  const flash = (text: string) => {
    window.clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = window.setTimeout(() => setToast(''), 1800);
  };

  // Picking a theme previews it across the whole app straight away; Save keeps
  // it, and Discard — or leaving without saving — puts the saved one back.
  const pickTheme = (id: string) => {
    setTheme(id);
    applyTheme(id);
  };
  const savedThemeRef = useRef<string | null>(null);
  savedThemeRef.current = saved?.theme ?? null;
  useEffect(() => () => {
    if (savedThemeRef.current) applyTheme(savedThemeRef.current);
  }, []);

  const settingsDirty = useMemo(
    () => saved !== null && JSON.stringify({ pattern, excludePaths, theme, calendarView }) !== JSON.stringify(saved),
    [saved, pattern, excludePaths, theme, calendarView]
  );

  // Your profile's name and picture go through the same unsaved-changes bar as
  // everything else here, rather than a Save button of their own.
  const profiles = useProfiles();
  const me = profiles?.current ?? null;
  const [profileName, setProfileName] = useState(me?.name ?? '');
  const [profileAvatar, setProfileAvatar] = useState(me?.avatar ?? '');
  useEffect(() => {
    if (!me) return;
    setProfileName(me.name);
    setProfileAvatar(me.avatar);
  }, [me?.name, me?.avatar]); // eslint-disable-line react-hooks/exhaustive-deps
  // A photo picked but not saved yet: shrunk already, uploaded on Save.
  const PENDING = 'pending-photo';
  const [pendingPhoto, setPendingPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const dropPendingPhoto = () => {
    setPendingPhoto(prev => { if (prev) URL.revokeObjectURL(prev.url); return null; });
  };
  useEffect(() => () => { if (pendingPhoto) URL.revokeObjectURL(pendingPhoto.url); }, [pendingPhoto]);
  // Set by the × on your saved photo: it disappears now and is deleted on Save.
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const customPicture = pendingPhoto
    ? { value: PENDING, url: pendingPhoto.url }
    : me?.avatar.startsWith('custom:') && !photoRemoved ? { value: me.avatar, url: avatarUrl(me.avatar) } : null;
  const removePhoto = () => {
    if (pendingPhoto) dropPendingPhoto();
    else setPhotoRemoved(true);
    // Still showing the photo that's going? Fall back to the default picture.
    if (profileAvatar === PENDING || profileAvatar.startsWith('custom:')) setProfileAvatar('avatar-1');
  };
  const pickPhoto = async (file: File) => {
    setPreparingPhoto(true);
    try {
      const blob = await squarePicture(file);
      dropPendingPhoto();
      setPendingPhoto({ blob, url: URL.createObjectURL(blob) });
      setProfileAvatar(PENDING);
    } catch (err) {
      flash(t(err instanceof PictureError && err.code === 'too_large' ? 'profiles.photo_too_large' : 'profiles.photo_not_image'));
    } finally {
      setPreparingPhoto(false);
    }
  };
  const profileDirty = Boolean(me) && (profileName.trim() !== me!.name || profileAvatar !== me!.avatar);

  // Your backup schedule: edited here, saved with everything else by the bar.
  const [backupInfo, setBackupInfo] = useState<BackupInfo | null>(null);
  const [backupPrefs, setBackupPrefs] = useState<BackupPrefs | null>(null);
  const loadBackup = () => getMyBackup()
    .then(info => { setBackupInfo(info); setBackupPrefs({ everyDays: info.everyDays, keep: info.keep, dir: info.dir }); })
    .catch(() => { /* the card just doesn't show */ });
  useEffect(() => { if (me) loadBackup(); }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const backupDirty = Boolean(backupInfo && backupPrefs) && (
    backupPrefs!.everyDays !== backupInfo!.everyDays || backupPrefs!.keep !== backupInfo!.keep || backupPrefs!.dir !== backupInfo!.dir
  );

  const dirty = settingsDirty || profileDirty || backupDirty;

  const handleBrowseDirectory = async () => {
    const picked = await window.myFitnessPlan?.pickDirectory();
    if (picked) setDirectory(picked);
  };

  const handleBrowseExclude = async () => {
    const picked = await window.myFitnessPlan?.pickDirectory();
    if (!picked) return;
    setExcludePaths(prev => (prev.includes(picked) ? prev : [...prev, picked]));
    setNewExclude('');
  };

  const handleSetDirectory = async () => {
    setScanNote(null);
    setScanning(true);
    setScanProgress(null);

    // The scan request stays open for the whole run (one ffmpeg pass per video),
    // so progress is polled from a separate endpoint while it is in flight.
    const poll = window.setInterval(() => {
      fetch('/api/library/scan-progress')
        .then(res => res.json())
        .then((data: ScanProgress) => { if (data.active) setScanProgress(data); })
        .catch(() => {});
    }, 400);

    try {
      const res = await fetch('/api/library/set-directory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory })
      });
      const data = await res.json();
      if (!data.error) announceSettingsSaved();
      if (data.error) setScanNote({ text: `Error: ${data.error}`, ok: false });
      else if (data.skippedCleanup) {
        // The scan couldn't see the whole folder, so nothing was removed from
        // the library. Say so — a silent "found 0 videos" looks like success.
        setScanNote({ text: `${t('settings.found_videos', { count: data.count })} ${t('settings.scan_incomplete')}`, ok: false });
      } else setScanNote({ text: t('settings.found_videos', { count: data.count }), ok: true });
    } catch {
      setScanNote({ text: t('settings.failed_connect'), ok: false });
    } finally {
      window.clearInterval(poll);
      setScanning(false);
      setScanProgress(null);
    }
  };

  const handleSaveSettings = async () => {
    if (profileDirty && !profileName.trim()) {
      flash(t('profiles.name_required'));
      return;
    }
    try {
      if (profileDirty) {
        if (profileAvatar === PENDING && pendingPhoto) {
          // If the upload fails, nothing else is saved and the bar stays, so
          // it can simply be tried again; the old picture is untouched.
          try {
            await uploadMyPicture(pendingPhoto.blob);
          } catch {
            flash(t('profiles.photo_failed'));
            return;
          }
          dropPendingPhoto();
          if (profileName.trim() !== me!.name) await updateMyProfile({ name: profileName.trim() });
        } else {
          await updateMyProfile({ name: profileName.trim(), avatar: profileAvatar });
        }
        await profiles?.refresh();
        setPhotoRemoved(false);
      }
      if (backupDirty && backupPrefs) {
        try {
          await saveMyBackup(backupPrefs);
          await loadBackup();
        } catch {
          flash(t('backup.folder_failed'));
          return;
        }
      }
      if (!settingsDirty) {
        flash(t('settings.settings_saved'));
        return;
      }
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workout_pattern: pattern,
          exclude_paths: excludePaths,
          theme: theme,
          calendar_view: calendarView
        })
      });
      if (!res.ok) throw new Error('failed');
      setSaved({ pattern, excludePaths, theme, calendarView });
      announceSettingsSaved();
      applyTheme(theme);
      flash(t('settings.settings_saved'));
    } catch {
      flash(t('settings.failed_save'));
    }
  };

  const handleDiscard = () => {
    if (me) {
      setProfileName(me.name);
      setProfileAvatar(me.avatar);
    }
    dropPendingPhoto();
    setPhotoRemoved(false);
    if (backupInfo) setBackupPrefs({ everyDays: backupInfo.everyDays, keep: backupInfo.keep, dir: backupInfo.dir });
    if (!saved) return;
    setPattern(saved.pattern);
    setExcludePaths(saved.excludePaths);
    setTheme(saved.theme);
    applyTheme(saved.theme);
    setCalendarView(saved.calendarView);
  };

  const handleAddExclude = () => {
    const trimmed = newExclude.trim();
    if (!trimmed) return;
    if (!excludePaths.includes(trimmed)) setExcludePaths([...excludePaths, trimmed]);
    setNewExclude('');
  };

  const toggleDay = (index: number) => setPattern(pattern.map((v, i) => (i === index ? (v === 1 ? 0 : 1) : v)));
  const addDay = () => { if (pattern.length < MAX_CYCLE) setPattern([...pattern, 1]); };
  const removeDay = () => { if (pattern.length > 1) setPattern(pattern.slice(0, -1)); };

  const workoutDays = pattern.filter(v => v === 1).length;
  // A scan of this library that's running anyway (started here before you
  // left the page, from the Library, or by auto-scan) shows here too, with its
  // progress, and its result once it ends.
  const sharedScan = useScanStatus();
  const otherScan = !scanning && Boolean(sharedScan?.active && sharedScan.mine);
  const scanShown = scanning || otherScan;
  const progress: ScanProgress | null = scanning ? scanProgress : otherScan && sharedScan ? sharedScan : null;
  const scanPct = progress && progress.total > 0 ? (progress.processed / progress.total) * 100 : null;
  const watchedScan = useRef<number | null>(null);
  useEffect(() => {
    if (!sharedScan?.mine) return;
    if (sharedScan.active && !scanning) { watchedScan.current = sharedScan.id; return; }
    if (!sharedScan.active && watchedScan.current === sharedScan.id && sharedScan.result) {
      watchedScan.current = null;
      const r = sharedScan.result;
      if (r.error) setScanNote({ text: `Error: ${r.error}`, ok: false });
      else if (r.skippedCleanup) setScanNote({ text: `${t('settings.found_videos', { count: r.count })} ${t('settings.scan_incomplete')}`, ok: false });
      else setScanNote({ text: t('settings.found_videos', { count: r.count }), ok: true });
    }
  }, [sharedScan, scanning, t]);

  return (
    <div className="st">
      <div className="rx-wrap st-wrap">
        <h1 className="rx-h1 st-title">{t('nav.settings')}</h1>

        {/* Grouping only — every field keeps the behaviour it had, including the
            shared Save, which writes the pattern, exclusions, theme and calendar
            layout together whichever tab is open. */}
        <div className="st-tabs-wrap">
          <div className="st-tabs" role="tablist">
            {tabs.map(({ id, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? 'is-on' : ''}
                onClick={() => setTab(id)}
              >
                <Icon size={15} />
                <span>{t(`settings.tab_${id}`)}</span>
              </button>
            ))}
          </div>
        </div>

        {tab === 'workouts' && (
          <div className="st-stack">
            {/* Folders on the computer: chosen there, not with a TV remote. */}
            {!isTv && (<>
            <section className="st-card">
              <header>
                <h2>{t('settings.video_library_path')}</h2>
                <p>{t('settings.video_library_path_msg')}</p>
              </header>
              <div className="st-row">
                <label className="st-field st-field--mono">
                  <Folder size={17} />
                  <input ref={folderInput} type="text" value={directory} onChange={e => setDirectory(e.target.value)} spellCheck={false} placeholder={t('settings.video_library_path_placeholder')} />
                </label>
                <div className="st-btns">
                  {canBrowseFolders && (
                    <button type="button" className="st-btn" onClick={handleBrowseDirectory}>{t('settings.browse')}</button>
                  )}
                  <button type="button" className="st-btn st-btn--primary" onClick={handleSetDirectory} disabled={scanShown}>
                    {scanShown ? <Loader size={15} className="st-spin" /> : <RefreshCw size={15} />}
                    {scanShown ? t('settings.scanning') : t('settings.scan')}
                  </button>
                </div>
              </div>

              {scanShown && (
                <div className="st-scan">
                  <div className="st-scan-head">
                    <span>
                      {progress && progress.phase === 'processing' && progress.total > 0
                        ? t('settings.scan_progress', { processed: progress.processed, total: progress.total })
                        : t('settings.scan_discovering')}
                    </span>
                    {scanPct !== null && <strong>{Math.round(scanPct)}%</strong>}
                  </div>
                  {/* Before the file list is known there is no percentage to show,
                      so the bar runs as an indeterminate sweep instead. */}
                  <div className={`rx-progress st-scan-bar${scanPct === null ? ' is-indeterminate' : ''}`}>
                    <span style={scanPct !== null ? { width: `${scanPct}%` } : undefined} />
                  </div>
                  {progress?.currentFile && <div className="st-scan-file" title={progress.currentFile}>{progress.currentFile}</div>}
                </div>
              )}

              {scanNote && !scanShown && (
                <div className={`st-note ${scanNote.ok ? 'is-ok' : 'is-bad'}`}>
                  <CircleCheck size={15} />
                  {scanNote.text}
                </div>
              )}

              {autoScan !== null && (
                <div className="st-autoscan">
                  <div className="st-autoscan-text">
                    <strong>{t('settings.auto_scan')}</strong>
                    <p>{t('settings.auto_scan_msg')}</p>
                  </div>
                  <div className="rx-seg" role="group" aria-label={t('settings.auto_scan')}>
                    {AUTO_SCANS.map(mode => (
                      <button key={mode} type="button" className={autoScan === mode ? 'is-on' : ''} aria-pressed={autoScan === mode} onClick={() => changeAutoScan(mode)}>
                        {t(`settings.auto_scan_${mode}`)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="st-card">
              <header>
                <h2>{t('settings.exclude_folders')}</h2>
                <p>{t('settings.exclude_folders_msg')}</p>
              </header>
              <div className="st-row">
                <input
                  className="st-input st-input--mono"
                  type="text"
                  placeholder={t('settings.path_placeholder')}
                  value={newExclude}
                  onChange={e => setNewExclude(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddExclude(); }}
                  spellCheck={false}
                />
                <div className="st-btns">
                  {canBrowseFolders && (
                    <button type="button" className="st-btn" onClick={handleBrowseExclude}>{t('settings.browse')}</button>
                  )}
                  <button type="button" className="st-btn st-btn--soft" onClick={handleAddExclude}>{t('settings.add')}</button>
                </div>
              </div>
              {excludePaths.length > 0 && (
                <ul className="st-list">
                  {excludePaths.map(p => (
                    <li key={p}>
                      <FolderX size={16} />
                      <span title={p}>{p}</span>
                      <button type="button" aria-label={t('settings.remove')} title={t('settings.remove')} onClick={() => setExcludePaths(excludePaths.filter(x => x !== p))}>
                        <X size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            </>)}

            <section className="st-card">
              <header>
                <h2>{t('settings.schedule_pattern')}</h2>
                <p>{t('settings.schedule_pattern_msg')}</p>
              </header>
              <div className="st-days" style={{ ['--cols' as string]: Math.max(7, pattern.length) }}>
                {pattern.map((isWorkout, idx) => (
                  <button key={idx} type="button" className={`st-day${isWorkout ? ' is-work' : ''}`} onClick={() => toggleDay(idx)} aria-pressed={isWorkout === 1}>
                    <span>{t('settings.day_n', { n: idx + 1 })}</span>
                    {isWorkout ? <Dumbbell size={19} /> : <Moon size={19} />}
                    <span>{isWorkout ? t('settings.workout') : t('settings.rest')}</span>
                  </button>
                ))}
              </div>
              <div className="st-cycle">
                <span>{t('settings.workout_days_in_every', { count: workoutDays })}</span>
                <div className="st-stepper">
                  <button type="button" onClick={removeDay} disabled={pattern.length <= 1} aria-label={t('settings.remove_day')}><Minus size={15} /></button>
                  <span>{pattern.length}</span>
                  <button type="button" onClick={addDay} disabled={pattern.length >= MAX_CYCLE} aria-label={t('settings.add_day')}><Plus size={15} /></button>
                </div>
                <span>{t('settings.days_unit')}</span>
              </div>
            </section>

            <section className="st-card st-card--inline">
              <header>
                <h2>{t('settings.mood_tracking')}</h2>
                <p>{t('settings.mood_tracking_msg')}</p>
              </header>
              {moodTracking !== null && (
                <div className="rx-seg" role="group" aria-label={t('settings.mood_tracking')}>
                  <button type="button" className={moodTracking ? 'is-on' : ''} aria-pressed={moodTracking} onClick={() => changeMoodTracking(true)}>{t('settings.mood_on')}</button>
                  <button type="button" className={!moodTracking ? 'is-on' : ''} aria-pressed={!moodTracking} onClick={() => changeMoodTracking(false)}>{t('settings.mood_off')}</button>
                </div>
              )}
            </section>

            <section className="st-card st-card--inline">
              <header>
                <h2>{t('settings.free_plans')}</h2>
                <p>{t('settings.free_plans_msg')}</p>
              </header>
              {freePlansShown !== null && (
                <div className="rx-seg" role="group" aria-label={t('settings.free_plans')}>
                  <button type="button" className={freePlansShown ? 'is-on' : ''} aria-pressed={freePlansShown} onClick={() => changeFreePlansShown(true)}>{t('settings.mood_on')}</button>
                  <button type="button" className={!freePlansShown ? 'is-on' : ''} aria-pressed={!freePlansShown} onClick={() => changeFreePlansShown(false)}>{t('settings.mood_off')}</button>
                </div>
              )}
            </section>

            {canRemind && (
              <section className="st-card st-remind">
                <div className="st-remind-top">
                  <header>
                    <h2>{t('settings.reminders')}</h2>
                    <p>{t('settings.reminders_msg')}</p>
                  </header>
                  {reminders !== null && (
                    <div className="rx-seg" role="group" aria-label={t('settings.reminders')}>
                      <button type="button" className={reminders ? 'is-on' : ''} aria-pressed={reminders} onClick={() => changeReminders(true)}>{t('settings.mood_on')}</button>
                      <button type="button" className={!reminders ? 'is-on' : ''} aria-pressed={!reminders} onClick={() => changeReminders(false)}>{t('settings.mood_off')}</button>
                    </div>
                  )}
                </div>
                <div className={`st-remind-more${reminders ? ' is-open' : ''}`} aria-hidden={!reminders}>
                  <div>
                    <div className="st-remind-row">
                      <label className="st-remind-time">
                        <span>{t('settings.reminder_time')}</span>
                        <input type="time" value={reminderTime} step={300} tabIndex={reminders ? 0 : -1} onChange={e => changeReminderTime(e.target.value)} />
                      </label>
                      <button type="button" className="rx-btn" tabIndex={reminders ? 0 : -1} onClick={testReminder}>{t('settings.reminder_test')}</button>
                    </div>
                    <p className="st-remind-note">{t(reminderTested ? 'settings.reminder_tested' : 'settings.reminder_note')}</p>
                  </div>
                </div>
              </section>
            )}

            <CustomTagsSection />
            <ActivitiesSection />
            <CategoriesSection />
          </div>
        )}

        {tab === 'appearance' && (
          <div className="st-stack">
            <section className="st-card">
              <header>
                <h2>{t('settings.appearance')}</h2>
                <p>{t('settings.appearance_msg')}</p>
              </header>
              <div className="st-themes">
                {THEMES.map(th => (
                  <button
                    key={th.id}
                    type="button"
                    className={`st-theme${theme === th.id ? ' is-on' : ''}`}
                    style={{ background: th.bg, color: th.fg }}
                    onClick={() => pickTheme(th.id)}
                    aria-pressed={theme === th.id}
                  >
                    <span className="st-theme-dots">
                      <i style={{ background: th.accent }} />
                      <i style={{ background: th.surface, border: '1px solid rgba(0,0,0,0.08)' }} />
                    </span>
                    <span className="st-theme-name">{t(`settings.themes.${th.id}`)}</span>
                    {theme === th.id && <span className="st-theme-check"><Check size={13} /></span>}
                  </button>
                ))}
              </div>
            </section>

            {!isTv && (
              <section className="st-card st-card--inline">
                <header>
                  <h2>{t('settings.glass')}</h2>
                  <p>{t('settings.glass_msg')}</p>
                </header>
                {glass !== null && (
                  <div className="rx-seg" role="group" aria-label={t('settings.glass')}>
                    <button type="button" className={glass ? 'is-on' : ''} aria-pressed={glass} onClick={() => changeGlass(true, glassMotion)}>{t('settings.mood_on')}</button>
                    <button type="button" className={!glass ? 'is-on' : ''} aria-pressed={!glass} onClick={() => changeGlass(false, glassMotion)}>{t('settings.mood_off')}</button>
                  </div>
                )}
              </section>
            )}

            {!isTv && glass && (
              <section className="st-card st-card--inline">
                <header>
                  <h2>{t('settings.glass_motion')}</h2>
                  <p>{t('settings.glass_motion_msg')}</p>
                </header>
                <div className="rx-seg" role="group" aria-label={t('settings.glass_motion')}>
                  <button type="button" className={glassMotion ? 'is-on' : ''} aria-pressed={glassMotion} onClick={() => changeGlass(true, true)}>{t('settings.mood_on')}</button>
                  <button type="button" className={!glassMotion ? 'is-on' : ''} aria-pressed={!glassMotion} onClick={() => changeGlass(true, false)}>{t('settings.mood_off')}</button>
                </div>
              </section>
            )}

            <section className="st-card">
              <header>
                <h2>{t('settings.calendar_layout')}</h2>
                <p>{t('settings.calendar_layout_msg')}</p>
              </header>
              <div className="st-layouts">
                {LAYOUTS.map(key => (
                  <button key={key} type="button" className={`st-layout${calendarView === key ? ' is-on' : ''}`} onClick={() => setCalendarView(key)} aria-pressed={calendarView === key}>
                    <span className={`st-layout-art st-layout-art--${key}`}>
                      {Array.from({ length: key === 'grid' ? 3 : 7 }).map((_, i) => <i key={i} className={key === 'tape' && i === 2 ? 'is-sel' : ''} />)}
                    </span>
                    <span className="st-layout-label">{t(`settings.layout_${key}`)}</span>
                    <span className="st-layout-note">{t(`settings.layout_${key}_note`)}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === 'language' && (
          <div className="st-stack">
            <section className="st-card">
              <header>
                <h2>{t('settings.language')}</h2>
                <p>{t('settings.language_msg')}</p>
              </header>
              <div className="rx-seg st-seg-full st-langs" role="group" aria-label={t('settings.language')}>
                {([['en', 'English'], ['pl', 'Polski']] as const).map(([code, name]) => {
                  const on = i18n.language.startsWith(code);
                  return <button key={code} type="button" lang={code} className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => i18n.changeLanguage(code)}><FlagIcon lang={code} />{name}</button>;
                })}
              </div>
            </section>
          </div>
        )}

        {/* Optional AI integration. Saves through its own endpoint, so it is
            unaffected by (and does not affect) the shared Save. */}
        {tab === 'ai' && <AiSettingsSection />}

        {tab === 'devices' && <DevicesSection />}

        {tab === 'profiles' && (
          <ProfilesSection
            name={profileName}
            onName={setProfileName}
            avatar={profileAvatar}
            onAvatar={setProfileAvatar}
            customPicture={customPicture}
            onUpload={pickPhoto}
            uploading={preparingPhoto}
            onRemovePhoto={removePhoto}
            backup={backupInfo && backupPrefs && me ? (
              <BackupSection
                info={backupInfo}
                prefs={backupPrefs}
                onPrefs={setBackupPrefs}
                onBackedUp={loadBackup}
                currentId={me.id}
              />
            ) : null}
          />
        )}

        {tab === 'about' && (
          <div className="st-stack">
            <section className="st-card st-about-logo">
              <img src="/logo.png" alt="" />
              <div className="st-about-name">HOME<span className="rx-brand-workout">WORKOUT</span>HERO</div>
              <div className="st-about-version">{t('about.version')} {appVersion || '—'}</div>
            </section>

            <section className="st-card">
              <header>
                <h2>{t('about.support')}</h2>
                <p>{t('about.support_text')}</p>
              </header>
              <div className="st-about-item">
                <h3>{t('about.guide')}</h3>
                <p>{t('about.guide_text')} <a href={guideUrl(i18n.language)} target="_blank" rel="noopener noreferrer">{guideUrl(i18n.language).replace('https://', '')}</a></p>
              </div>
              <div className="st-about-item">
                <h3>{t('about.email')}</h3>
                <p>{t('about.email_text')} <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
              </div>
            </section>

            <section className="st-card">
              <div className="st-about-item">
                <h3>{t('about.description')}</h3>
                <p>{t('about.description_text')}</p>
              </div>
              <div className="st-about-item">
                <h3>{t('about.website')}</h3>
                <p><a href="https://homeworkouthero.com/" target="_blank" rel="noopener noreferrer">homeworkouthero.com</a></p>
              </div>
              <div className="st-about-item">
                <h3>{t('about.created_by')}</h3>
                <p>
                  <strong>Klaudia Krzos</strong>
                  <br />
                  <a href="https://www.linkedin.com/in/klaudiacreativestuff/" target="_blank" rel="noopener noreferrer">{t('about.linkedin')}</a>
                  {' · '}
                  <a href="https://github.com/Klodizaur" target="_blank" rel="noopener noreferrer">{t('about.github')}</a>
                </p>
              </div>
              <div className="st-about-item">
                <h3>{t('about.license')}</h3>
                <p>{t('about.license_text')}</p>
                <p>
                  {t('about.non_commercial')}
                  <a href="https://github.com/Klodizaur/HomeWorkoutHero" target="_blank" rel="noopener noreferrer">{t('about.contribute')}</a>
                </p>
              </div>
            </section>
          </div>
        )}
      </div>

      {createPortal(
        <>
      {dirty && !toast && (
        <div className="st-bar" role="region" aria-label={t('settings.unsaved_changes')}>
          <span>{t('settings.unsaved_changes')}</span>
          <button type="button" className="st-bar-discard" onClick={handleDiscard}>{t('settings.discard')}</button>
          <button type="button" className="st-bar-save" onClick={handleSaveSettings}>{t('settings.save')}</button>
        </div>
      )}
      {toast && (
        <div className="st-toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
        </>,
        document.body
      )}
    </div>
  );
}
