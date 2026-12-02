import { FastifyInstance } from 'fastify';
import { ActivityError, addCustomActivity, listCustomActivities, removeCustomActivity, updateCustomActivity } from '../activities.js';
import { requireProfile } from '../profiles.js';

/** This profile's own activities (the built-in ones live in the client). */
export default async function activityRoutes(fastify: FastifyInstance) {
  const fail = (reply: any, err: unknown) => {
    if (err instanceof ActivityError) return reply.code(err.code === 'not_found' ? 404 : 400).send({ error: err.code, code: err.code });
    throw err;
  };

  fastify.get('/', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    return reply.send({ custom: listCustomActivities(profileId) });
  });

  fastify.post('/', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = (request.body || {}) as { label?: unknown; icon?: unknown };
    try { return reply.send(addCustomActivity(profileId, body.label, body.icon)); } catch (err) { return fail(reply, err); }
  });

  fastify.put('/:id', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { id } = request.params as { id: string };
    try { return reply.send(updateCustomActivity(profileId, id, (request.body || {}) as any)); } catch (err) { return fail(reply, err); }
  });

  fastify.delete('/:id', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { id } = request.params as { id: string };
    try { removeCustomActivity(profileId, id); return reply.send({ success: true }); } catch (err) { return fail(reply, err); }
  });
}
