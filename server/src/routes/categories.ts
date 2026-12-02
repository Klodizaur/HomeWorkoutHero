/**
 * Plan categories a profile made up itself ("Christmas", "Kids"), beside the
 * built-in ones. Each profile has its own: the names it added, plus any
 * category its plans use (a plan imported from a file brings its category
 * along, so that joins the list too). Renaming one moves its plans with it;
 * deleting one leaves its plans uncategorised.
 */
import { FastifyInstance } from 'fastify';
import db from '../db.js';
import { getProfileSetting, profileHook, setProfileSetting } from '../profiles.js';

/** The built-in categories: stored as these keys, shown in the app's language. */
export const PRESET_CATEGORIES = [
  'reduction', 'strength', 'cardio', 'mobility', 'endurance', 'flexibility', 'low-impact', 'stretching', 'kids', 'dance',
];
const MAX_NAME = 60;
const MAX_CATEGORIES = 200;
const SETTING = 'custom_categories';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const clean = (raw: unknown) => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '');
const isPreset = (name: string) => PRESET_CATEGORIES.includes(fold(name));

function stored(profileId: string): string[] {
  try {
    const list = JSON.parse(getProfileSetting(profileId, SETTING) || '[]');
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())) : [];
  } catch {
    return [];
  }
}
const save = (profileId: string, list: string[]) => setProfileSetting(profileId, SETTING, JSON.stringify(list.slice(0, MAX_CATEGORIES)));

/** This profile's own categories, A→Z, each with how many of its plans are in it. */
export function listCategories(profileId: string): { name: string; plans: number }[] {
  const used = db.prepare(`
    SELECT category AS name, COUNT(*) AS n FROM workout_plans
    WHERE profile_id = ? AND COALESCE(is_break, 0) = 0 AND category IS NOT NULL AND TRIM(category) <> ''
    GROUP BY category
  `).all(profileId) as { name: string; n: number }[];
  const byFold = new Map<string, { name: string; plans: number }>();
  for (const name of stored(profileId)) if (!isPreset(name)) byFold.set(fold(name), { name, plans: 0 });
  for (const row of used) {
    if (isPreset(row.name)) continue;
    const key = fold(row.name);
    const entry = byFold.get(key) || { name: row.name, plans: 0 };
    entry.plans += row.n;
    byFold.set(key, entry);
  }
  return [...byFold.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export default async function categoryRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', profileHook);

  fastify.get('/', async request => ({ custom: listCategories(request.profileId) }));

  /** Add one. A name that only differs in case or spacing from one you have is that one. */
  fastify.post('/', async (request, reply) => {
    const name = clean((request.body as { name?: unknown } | null)?.name);
    if (!name) return reply.code(400).send({ error: 'empty', code: 'empty' });
    if (isPreset(name)) return reply.code(400).send({ error: 'built_in', code: 'built_in' });
    const existing = listCategories(request.profileId).find(c => fold(c.name) === fold(name));
    if (!existing) save(request.profileId, [...stored(request.profileId), name]);
    return { name: existing?.name ?? name, custom: listCategories(request.profileId) };
  });

  /** Rename one; its plans move with it (onto an existing one, when the new name is one you have). */
  fastify.put('/', async (request, reply) => {
    const body = (request.body || {}) as { from?: unknown; to?: unknown };
    const from = clean(body.from);
    const to = clean(body.to);
    if (!from || !to) return reply.code(400).send({ error: 'empty', code: 'empty' });
    if (isPreset(to)) return reply.code(400).send({ error: 'built_in', code: 'built_in' });
    const mine = listCategories(request.profileId);
    const current = mine.find(c => fold(c.name) === fold(from));
    if (!current) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
    const target = mine.find(c => fold(c.name) === fold(to) && c !== current)?.name ?? to;
    db.transaction(() => {
      db.prepare('UPDATE workout_plans SET category = ? WHERE profile_id = ? AND category = ?').run(target, request.profileId, current.name);
      save(request.profileId, [...stored(request.profileId).filter(n => fold(n) !== fold(current.name) && fold(n) !== fold(target)), target]);
    })();
    return { name: target, custom: listCategories(request.profileId) };
  });

  /** Delete one: its plans stay, without a category. Says how many moved. */
  fastify.delete('/', async (request, reply) => {
    const name = clean((request.body as { name?: unknown } | null)?.name);
    const current = listCategories(request.profileId).find(c => fold(c.name) === fold(name));
    if (!current) return reply.code(404).send({ error: 'not_found', code: 'not_found' });
    let moved = 0;
    db.transaction(() => {
      moved = db.prepare('UPDATE workout_plans SET category = NULL WHERE profile_id = ? AND category = ?').run(request.profileId, current.name).changes;
      save(request.profileId, stored(request.profileId).filter(n => fold(n) !== fold(current.name)));
    })();
    return { moved, custom: listCategories(request.profileId) };
  });
}
