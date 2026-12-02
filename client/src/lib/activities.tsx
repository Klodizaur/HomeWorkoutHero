/**
 * Activities: what an activity day is (swimming, a walk, a gym class), so it
 * gets its own icon and can be picked instead of typed. Twelve are built in;
 * people add their own (server: activities.ts), shared like custom tags.
 * A day stores one key: a built-in name, or a custom activity's id ("a_…").
 */
import { useEffect, useState } from 'react';
import {
  Activity, Baby, Bike, Dog, Dumbbell, Flame, Flower2, Footprints, Goal, HandHeart, HeartPulse, LucideIcon,
  Mountain, MountainSnow, Music, PersonStanding, Route, Sailboat, Sprout, Sun, Swords, Tent, Timer, TreePine,
  Trophy, Volleyball, Waves, Wind, Zap,
} from 'lucide-react';

/** Every icon an activity can wear, by name (the server keeps the same list). */
export const ACTIVITY_ICONS: Record<string, LucideIcon> = {
  activity: Activity, waves: Waves, footprints: Footprints, route: Route, bike: Bike, mountain: Mountain,
  'mountain-snow': MountainSnow, dumbbell: Dumbbell, music: Music, 'person-standing': PersonStanding,
  volleyball: Volleyball, sailboat: Sailboat, 'tree-pine': TreePine, 'flower-2': Flower2, 'heart-pulse': HeartPulse,
  timer: Timer, goal: Goal, trophy: Trophy, swords: Swords, sun: Sun, tent: Tent, dog: Dog, zap: Zap,
  flame: Flame, wind: Wind, sprout: Sprout, baby: Baby, 'hand-heart': HandHeart,
};

/** The built-in activities: key, icon, and words that suggest it in a day's text. */
/** Tags a built-in activity starts with when added to a day (they can be changed there). */
type Defaults = { trainingType: string[]; bodyParts: string[]; intensity: string | null };
const d = (trainingType: string[], bodyParts: string[], intensity: string | null): Defaults => ({ trainingType, bodyParts, intensity });

export const BUILTIN_ACTIVITIES: { key: string; icon: string; words: RegExp; tags: Defaults }[] = [
  { key: 'swimming', icon: 'waves', words: /swim|pool|basen|pływ|plyw/i, tags: d(['Cardio'], ['full_body'], 'medium') },
  { key: 'walking', icon: 'footprints', words: /walk|spacer|marsz|nordic/i, tags: d(['Walking'], ['legs'], 'low') },
  { key: 'running', icon: 'route', words: /\brun|jog|bieg/i, tags: d(['Running', 'Cardio'], ['legs'], 'high') },
  { key: 'cycling', icon: 'bike', words: /cycl|bike|rower|spin/i, tags: d(['Cardio'], ['legs'], 'medium') },
  { key: 'hiking', icon: 'mountain', words: /hik|trek|góry|gory|wędr|wedr/i, tags: d(['Walking', 'Cardio'], ['legs'], 'medium') },
  { key: 'skiing', icon: 'mountain-snow', words: /ski|snowboard|narty|narci/i, tags: d(['Cardio'], ['legs', 'core'], 'high') },
  { key: 'gym', icon: 'dumbbell', words: /gym|siłown|silown|weights/i, tags: d(['Strength'], ['full_body'], 'medium') },
  { key: 'dance', icon: 'music', words: /danc|taniec|tańc|zumba/i, tags: d(['Dance'], ['full_body'], 'medium') },
  { key: 'yoga', icon: 'person-standing', words: /yoga|joga|pilates class|stretch class/i, tags: d(['Yoga'], ['full_body'], 'low') },
  { key: 'team_sports', icon: 'volleyball', words: /football|soccer|basket|volley|tennis|piłk|pilk|siatk|tenis|padel/i, tags: d(['Cardio'], ['full_body'], 'high') },
  { key: 'rowing', icon: 'sailboat', words: /row|kayak|canoe|sail|kajak|wiosł|wiosl|żagl|zagl/i, tags: d(['Cardio'], ['upper_body', 'back'], 'medium') },
  { key: 'outdoors', icon: 'tree-pine', words: /garden|outdoor|ogród|ogrod|las\b|forest/i, tags: d([], [], 'low') },
];

export interface CustomActivity { id: string; label: string; icon: string }

// One shared copy of your own activities, loaded once and kept fresh.
let custom: CustomActivity[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());

export function loadActivities(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = fetch('/api/activities')
    .then(r => (r.ok ? r.json() : { custom: [] }))
    .then(data => { custom = Array.isArray(data.custom) ? data.custom : []; notify(); })
    .catch(() => { custom = custom ?? []; });
  return loading;
}

/** Your own activities (and a way to refresh after adding one). */
export function useActivities(): { custom: CustomActivity[]; refresh: () => Promise<void> } {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump(n => n + 1);
    listeners.add(fn);
    if (!custom) loadActivities();
    return () => { listeners.delete(fn); };
  }, []);
  return { custom: custom ?? [], refresh: () => loadActivities(true) };
}

export async function addActivity(label: string, icon: string): Promise<CustomActivity | null> {
  const res = await fetch('/api/activities', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, icon }) });
  if (!res.ok) return null;
  const made = await res.json();
  await loadActivities(true);
  return made;
}

export async function removeActivity(id: string): Promise<boolean> {
  const res = await fetch(`/api/activities/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (res.ok) await loadActivities(true);
  return res.ok;
}

export async function updateActivity(id: string, patch: { label?: string; icon?: string }): Promise<boolean> {
  const res = await fetch(`/api/activities/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  if (res.ok) await loadActivities(true);
  return res.ok;
}

/** An activity's icon name: its own, or, for a day saved before activities existed, a guess from its text. */
export function activityIconName(key: string | null | undefined, text?: string | null): string {
  if (key) {
    const builtin = BUILTIN_ACTIVITIES.find(a => a.key === key);
    if (builtin) return builtin.icon;
    const mine = (custom || []).find(a => a.id === key);
    if (mine && ACTIVITY_ICONS[mine.icon]) return mine.icon;
  }
  if (text) {
    const guess = BUILTIN_ACTIVITIES.find(a => a.words.test(text));
    if (guess) return guess.icon;
  }
  return 'activity';
}

/** An activity's icon as a component. */
export function ActivityIcon({ activity, text, icon, size }: { activity?: string | null; text?: string | null; icon?: string; size: number }) {
  useActivities();
  const Icon = ACTIVITY_ICONS[icon ?? activityIconName(activity, text)] || Activity;
  return <Icon size={size} aria-hidden />;
}
