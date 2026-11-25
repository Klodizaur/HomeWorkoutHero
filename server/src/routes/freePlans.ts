/**
 * Free plans: ready-made plans published in the HomeWorkoutHero_Plans
 * repository, browsed and added from inside the app.
 *
 * The website proxies homeworkouthero.com/plans-feed/* to that repository's
 * files, and this reads the same feed: `index.json` lists the plans (with stats
 * worked out from each file when it was published), and `plans/<slug>/plan.json`
 * is the plan itself, in the app's own export format. Adding one goes through
 * the same import as a plan file picked from disk.
 *
 * The server fetches rather than the page, so the browser never has to talk to
 * the feed directly (no CORS to arrange), and every screen the app serves on
 * the network (phone, TV) gets the same list.
 */
import { FastifyInstance } from 'fastify';
import db from '../db.js';
import { profileHook } from '../profiles.js';
import { importPlans, validateExportFile } from '../planTransfer.js';
import { backfillYoutubeThumbnails } from './external.js';

/** Where the feed lives. Overridable so a local copy can be tested before it's published. */
export const feedBase = () => (process.env.HWH_PLANS_FEED || 'https://homeworkouthero.com/plans-feed').replace(/\/+$/, '');

const TIMEOUT_MS = 12_000;
const INDEX_TTL_MS = 5 * 60_000;
const PLAN_TTL_MS = 30 * 60_000;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_PLAN_BYTES = 5 * 1024 * 1024;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export interface FreePlanEntry {
  slug: string;
  name: string;
  category: string | null;
  description: string | null;
  summary: { en: string; pl?: string };
  credits: { name: string; url: string }[];
  author: string | null;
  added: string;
  file: string;
  cover: string | null;
  stats: { workouts: number; videos: number; sessionMinutes: number | null; weeks: number | null; rhythm: number[] | null };
  tags: { trainingType: string[]; bodyParts: string[]; equipment: string[]; intensity: string[] };
  /** The plan's first few YouTube video IDs, for a cover collage when it has no cover. */
  preview?: string[];
}

class FeedError extends Error {}

async function fetchJson(url: string, maxBytes: number): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
  } catch {
    throw new FeedError('feed_unreachable');
  }
  if (!res.ok) throw new FeedError(res.status === 404 ? 'not_found' : 'feed_unreachable');
  const text = await res.text();
  if (text.length > maxBytes) throw new FeedError('feed_invalid');
  try {
    return JSON.parse(text);
  } catch {
    throw new FeedError('feed_invalid');
  }
}

// A short cache: the list changes when a plan is published, not by the minute,
// and opening the library twice shouldn't fetch it twice.
let indexCache: { base: string; at: number; plans: FreePlanEntry[] } | null = null;
const planCache = new Map<string, { at: number; file: unknown }>();

/** Drop the caches (tests, or a "try again" after the feed was unreachable). */
export function clearFreePlanCache() {
  indexCache = null;
  planCache.clear();
}

async function loadIndex(): Promise<FreePlanEntry[]> {
  const base = feedBase();
  if (indexCache && indexCache.base === base && Date.now() - indexCache.at < INDEX_TTL_MS) return indexCache.plans;
  const data = await fetchJson(`${base}/index.json`, MAX_INDEX_BYTES) as { plans?: unknown };
  if (!data || !Array.isArray(data.plans)) throw new FeedError('feed_invalid');
  // Only entries shaped like the index the repo's script writes; anything else is skipped.
  const plans = (data.plans as FreePlanEntry[]).filter(p =>
    p && typeof p.slug === 'string' && SLUG.test(p.slug) && typeof p.name === 'string'
    && typeof p.file === 'string' && p.stats && typeof p.stats.workouts === 'number'
  );
  indexCache = { base, at: Date.now(), plans };
  return plans;
}

async function loadPlanFile(entry: FreePlanEntry): Promise<unknown> {
  const key = `${feedBase()}|${entry.slug}`;
  const cached = planCache.get(key);
  if (cached && Date.now() - cached.at < PLAN_TTL_MS) return cached.file;
  // The path comes from the index, but only ever as plans/<slug>/<file>: never anywhere else on the host.
  if (!/^plans\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.json$/.test(entry.file)) throw new FeedError('feed_invalid');
  const file = await fetchJson(`${feedBase()}/${entry.file}`, MAX_PLAN_BYTES);
  planCache.set(key, { at: Date.now(), file });
  return file;
}

/** A cover image's full address, when the plan has one. */
const coverUrl = (entry: FreePlanEntry) =>
  entry.cover && /^plans\/[a-z0-9-]+\/cover\.(jpe?g|png|webp)$/.test(entry.cover) ? `${feedBase()}/${entry.cover}` : null;

export default async function (fastify: FastifyInstance) {
  fastify.addHook('preHandler', profileHook);

  const sendError = (reply: any, err: unknown) => {
    const code = err instanceof FeedError ? err.message : 'feed_unreachable';
    return reply.code(code === 'not_found' ? 404 : 502).send({ error: code, code });
  };

  /** The published plans, each marked with whether this profile already has it (by name). */
  fastify.get('/', async (request, reply) => {
    const { refresh } = request.query as { refresh?: string };
    if (refresh) indexCache = null;
    let plans: FreePlanEntry[];
    try {
      plans = await loadIndex();
    } catch (err) {
      return sendError(reply, err);
    }
    const own = db.prepare('SELECT id, name FROM workout_plans WHERE profile_id = ? AND COALESCE(is_break, 0) = 0').all(request.profileId) as { id: string; name: string }[];
    const byName = new Map(own.map(p => [p.name.trim().toLowerCase(), p.id]));
    return reply.send({
      plans: plans.map(p => ({
        ...p,
        coverUrl: coverUrl(p),
        preview: (Array.isArray(p.preview) ? p.preview : []).filter(id => typeof id === 'string' && YOUTUBE_ID.test(id)).slice(0, 4),
        ownPlanId: byName.get(p.name.trim().toLowerCase()) ?? null,
      })),
    });
  });

  /** One plan, day by day, for the preview: what you'd get before adding it. */
  fastify.get('/:slug', async (request, reply) => {
    const { slug } = request.params as { slug: string };
    if (!SLUG.test(slug)) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
    try {
      const entry = (await loadIndex()).find(p => p.slug === slug);
      if (!entry) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
      const validated = validateExportFile(await loadPlanFile(entry));
      if (!validated.ok) return reply.code(502).send({ error: 'feed_invalid', code: 'feed_invalid' });
      const plan = validated.file.plans[0];
      const days = plan.workouts.map(w => ({
        name: w.name,
        placeholder: Boolean(w.placeholder),
        kind: w.placeholder ? (w.kind === 'activity' ? 'activity' : 'placeholder') : null,
        minutes: w.placeholder && typeof w.minutes === 'number' ? w.minutes : null,
        videos: (w.videos || []).map(v => ({
          title: v.title,
          source: v.source,
          externalId: v.externalId ?? null,
          durationSeconds: typeof v.durationSeconds === 'number' ? v.durationSeconds : null,
          trainingType: v.trainingType ?? [],
          bodyParts: v.bodyParts ?? [],
          equipment: v.equipment ?? [],
          intensity: v.intensity ?? null,
        })),
      }));
      return reply.send({ plan: { ...entry, coverUrl: coverUrl(entry) }, rhythm: plan.workoutPattern ?? null, days });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /** Add a plan to this profile: the same import as a file picked from disk. */
  fastify.post('/:slug/import', async (request, reply) => {
    const { slug } = request.params as { slug: string };
    if (!SLUG.test(slug)) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
    try {
      const entry = (await loadIndex()).find(p => p.slug === slug);
      if (!entry) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
      const validated = validateExportFile(await loadPlanFile(entry));
      if (!validated.ok) return reply.code(502).send({ error: 'feed_invalid', code: 'feed_invalid' });
      const { reports, planIds } = importPlans(request.profileId, validated.file);
    // Plan files carry YouTube IDs, not pictures: fetch the thumbnails now.
    await backfillYoutubeThumbnails();
      return reply.send({ success: true, planId: planIds[0], name: reports[0]?.importedAs ?? entry.name });
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
