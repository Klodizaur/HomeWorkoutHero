/**
 * The optional AI integration's HTTP surface.
 *
 * Entirely additive: nothing else in the server calls into it, and every
 * response it produces is a draft the client hands to the existing workout
 * builder. Deleting this file plus server/src/ai/ and the one `register` line
 * in index.ts removes the feature without touching a plan, a video, or the
 * schema.
 */
import { parseGoal } from '../ai/goalParse.js';
import { listCustomTags } from '../tags.js';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import db from '../db.js';
import { AiError, callModel, listModels } from '../ai/provider.js';
import { generatePlan } from '../ai/planBuilder.js';
import {
  cancelCleanJob,
  cleanDescription,
  dismissCleanJob,
  getCleanJob,
  startCleanJob,
} from '../ai/descriptionCleaner.js';
import { nudgeVideoProfiler, videoProfileStatus } from '../ai/videoProfiler.js';
import {
  AiProvider,
  aiProfile,
  getAiSettings,
  isAiConfigured,
  isLocalBaseUrl,
  saveAiSettings,
} from '../ai/settings.js';
import { VALID_INTENSITIES, VALID_LEVELS } from './library.js';
import { isKnownTag, TagKind } from '../tags.js';
import { getProfileSetting, profileHook, requireProfile } from '../profiles.js';

/** Keep list inputs to tags that exist, built in or custom. */
function knownTags(value: unknown, kind: TagKind): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => isKnownTag(kind, item));
}

function strings(value: unknown, limit = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, limit);
}

export default async function (fastify: FastifyInstance) {
  // AI settings (and the key) are per profile: every route here needs one, and
  // runs as it — including whatever it starts in the background.
  fastify.addHook('preHandler', profileHook);
  fastify.addHook('onRoute', route => {
    const handler = route.handler as (this: unknown, request: FastifyRequest, reply: FastifyReply) => unknown;
    route.handler = function (this: unknown, request: FastifyRequest, reply: FastifyReply) {
      return aiProfile.run(request.profileId, () => handler.call(this, request, reply));
    } as typeof route.handler;
  });

  /**
   * Whether the AI entry points should appear at all. The client checks this
   * before rendering anything, so an install with no key configured looks
   * exactly like an install without the feature.
   */
  fastify.get('/status', async (_request, reply) => {
    const settings = getAiSettings();
    return reply.send({
      available: isAiConfigured(settings),
      // Shapes the plan modal's form. Not a secret, and served here so opening
      // the modal doesn't need a second request to the settings endpoint.
      planFlow: settings.planFlow,
    });
  });

  /**
   * Current configuration for the settings screen. The key itself is never
   * returned — only whether one is stored.
   */
  fastify.get('/settings', async (_request, reply) => {
    const settings = getAiSettings();
    return reply.send({
      provider: settings.provider,
      baseUrl: settings.baseUrl,
      model: settings.model,
      descriptionLanguage: settings.descriptionLanguage,
      planFlow: settings.planFlow,
      videoProfiles: settings.videoProfiles,
      hasKey: Boolean(settings.apiKey),
      isLocal: isLocalBaseUrl(settings.baseUrl),
      available: isAiConfigured(settings),
    });
  });

  fastify.post('/settings', async (request, reply) => {
    const body = request.body as any;
    const provider: AiProvider | undefined =
      body?.provider === 'anthropic' || body?.provider === 'openai' ? body.provider : undefined;

    // Three states for the key: a string sets it, null clears it, and an
    // absent field leaves the stored one alone — so saving the model name
    // doesn't require the user to retype their key.
    let apiKey: string | null | undefined;
    if (body?.apiKey === null) apiKey = null;
    else if (typeof body?.apiKey === 'string') apiKey = body.apiKey;

    const language = body?.descriptionLanguage;

    saveAiSettings({
      provider,
      apiKey,
      planFlow: body?.planFlow === 'guided' || body?.planFlow === 'all' ? body.planFlow : undefined,
      videoProfiles: typeof body?.videoProfiles === 'boolean' ? body.videoProfiles : undefined,
      baseUrl: typeof body?.baseUrl === 'string' ? body.baseUrl : undefined,
      model: typeof body?.model === 'string' ? body.model : undefined,
      descriptionLanguage:
        language === '' || language === 'en' || language === 'pl' ? language : undefined,
    });

    const settings = getAiSettings();
    if (settings.videoProfiles) nudgeVideoProfiler(request.profileId);
    return reply.send({
      success: true,
      provider: settings.provider,
      baseUrl: settings.baseUrl,
      model: settings.model,
      descriptionLanguage: settings.descriptionLanguage,
      planFlow: settings.planFlow,
      videoProfiles: settings.videoProfiles,
      hasKey: Boolean(settings.apiKey),
      available: isAiConfigured(settings),
    });
  });

  /**
   * Models the configured endpoint serves, so the user picks one instead of
   * typing an exact, case-sensitive id from memory. An empty list is a valid
   * answer — it means this endpoint has no model listing, and the settings
   * screen falls back to a text field.
   */
  fastify.get('/models', async (_request, reply) => {
    try {
      return reply.send({ models: await listModels() });
    } catch (err) {
      return sendAiError(reply, err);
    }
  });

  /** One cheap round trip, so a bad key or model surfaces here and not mid-plan. */
  fastify.post('/test', async (_request, reply) => {
    try {
      const text = await callModel({
        system: 'Reply with the single word OK.',
        user: 'Reply with the single word OK.',
      });
      return reply.send({ success: true, reply: text.slice(0, 200) });
    } catch (err) {
      return sendAiError(reply, err);
    }
  });

  /**
   * Clean one description and hand it back.
   *
   * Deliberately does not save: the editor drops the result into the textarea
   * so the user reads it, keeps editing, and saves through the same path as any
   * hand-written description.
   */
  fastify.post('/clean-description', async (request, reply) => {
    const text = (request.body as any)?.text;
    if (typeof text !== 'string' || !text.trim()) {
      return reply.code(400).send({ error: 'Nothing to clean.', code: 'empty' });
    }
    try {
      return reply.send({ description: await cleanDescription(text) });
    } catch (err) {
      return sendAiError(reply, err);
    }
  });

  /**
   * Clean a whole album's descriptions in the background.
   *
   * Unlike the single-video route this writes straight to the library — there
   * is no reviewing a hundred descriptions one at a time — so the client
   * confirms first. Tags are never touched.
   */
  fastify.post('/clean-descriptions', async (request, reply) => {
    const body = request.body as any;
    const videoIds = strings(body?.videoIds, 2000);
    const label = typeof body?.label === 'string' ? body.label.slice(0, 120) : '';

    if (videoIds.length === 0) {
      return reply.code(400).send({ error: 'No videos to clean.', code: 'empty' });
    }
    try {
      return reply.send({ job: startCleanJob(request.profileId, videoIds, label) });
    } catch (err) {
      return sendAiError(reply, err);
    }
  });

  /**
   * How far the background video profiles have got for this profile's library.
   * Read by the one status line under the setting; nothing else in the UI.
   */
  fastify.get('/video-profiles/status', async (request, reply) => {
    return reply.send({
      enabled: getAiSettings().videoProfiles,
      ...videoProfileStatus(request.profileId),
    });
  });

  /** Progress for the running (or last finished) clean-up. */
  fastify.get('/clean-descriptions/status', async (request, reply) => {
    return reply.send({ job: getCleanJob(request.profileId) });
  });

  /** Stop after the batch in flight; already-cleaned descriptions are kept. */
  fastify.post('/clean-descriptions/cancel', async (request, reply) => {
    cancelCleanJob(request.profileId);
    return reply.send({ job: getCleanJob(request.profileId) });
  });

  /** Forget a finished job, so its progress panel stops coming back. */
  fastify.post('/clean-descriptions/dismiss', async (request, reply) => {
    dismissCleanJob(request.profileId);
    return reply.send({ success: true });
  });

  /**
   * Draft a plan. Returns weeks of video ids for the client to load into the
   * workout builder; nothing is saved until the user saves it there.
   */
  /** What the goal's own words say (days, rhythm, minutes, styles, kit, themes), to fill the builder's steps. No model call. */
  fastify.post('/parse-goal', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const text = (request.body as { text?: unknown } | null)?.text;
    if (typeof text !== 'string') return reply.code(400).send({ error: 'bad_request' });
    return reply.send(parseGoal(text.slice(0, 2000), listCustomTags(profileId).theme));
  });

  fastify.post('/generate-plan', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = request.body as any;

    try {
      const plan = await generatePlan({
        profileId,
        description: typeof body?.description === 'string' ? body.description : '',
        // The user picks a number of workout days, not weeks: empty AI day slots
        // are discarded on save, so a week count promised a length the saved
        // plan never had.
        workoutDays: Number(body?.workoutDays) || 1,
        // Pacing only — how often this person trains, so the model can space
        // hard sessions out. Taken from the rhythm the new plan will actually
        // use (sent by the builder), falling back to the global default.
        daysPerWeek: trainingDaysFromWorkoutPattern(profileId, body?.workoutPattern),
        maxMinutes: Number(body?.maxMinutes) || 0,
        equipment: knownTags(body?.equipment, 'equipment'),
        trainingTypes: knownTags(body?.trainingTypes, 'training_type'),
        bodyParts: knownTags(body?.bodyParts, 'body_part'),
        themes: knownTags(body?.themes, 'theme'),
        level: typeof body?.level === 'string' && (VALID_LEVELS as readonly string[]).includes(body.level) ? body.level : '',
        intensity:
          typeof body?.intensity === 'string' &&
          (VALID_INTENSITIES as readonly string[]).includes(body.intensity)
            ? body.intensity
            : '',
        includeAlbums: strings(body?.includeAlbums),
        excludeAlbums: strings(body?.excludeAlbums),
        excludeFolders: strings(body?.excludeFolders),
      });
      return reply.send(plan);
    } catch (err) {
      return sendAiError(reply, err);
    }
  });
}

function sendAiError(reply: any, err: unknown) {
  if (err instanceof AiError) {
    const status = err.code === 'auth' ? 401 : err.code === 'rate_limit' ? 429 : 502;
    return reply.code(status).send({ error: err.message, code: err.code });
  }
  reply.log.error(err);
  return reply.code(500).send({ error: 'Unexpected error while contacting the model.', code: 'unknown' });
}

/**
 * Roughly how often this person trains in a week.
 *
 * Used only to pace the draft — spacing hard sessions, judging progression. The
 * plan's own rhythm decides it when the builder sends one; otherwise the global
 * pattern from Settings stands in, and 3 covers a missing or unusable pattern.
 */
function trainingDaysFromWorkoutPattern(profileId: string, requested?: unknown): number {
  // Workouts per seven days, whatever the cycle's length: a four-week rhythm
  // with 20 workouts is five a week, not twenty.
  const countWorkouts = (pattern: unknown): number | null => {
    if (!Array.isArray(pattern) || pattern.length === 0) return null;
    const workouts = pattern.filter(day => Boolean(day)).length;
    return workouts > 0 ? Math.min(7, Math.max(1, Math.round((workouts * 7) / pattern.length))) : null;
  };

  const fromRequest = countWorkouts(requested);
  if (fromRequest) return fromRequest;

  try {
    return countWorkouts(JSON.parse(getProfileSetting(profileId, 'workout_pattern') || '[]')) ?? 3;
  } catch {
    return 3;
  }
}
