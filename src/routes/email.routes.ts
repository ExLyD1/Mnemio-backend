import type { FastifyInstance } from 'fastify';
import * as emailController from '../controllers/email.controller.js';

// Unauthenticated: the link in a reminder email must work without a login.
// The HMAC token in the query is what authorises it.
const emailRoutes = async (fastify: FastifyInstance) => {
    const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
    // GET: the link a person clicks. POST: RFC 8058 one-click from the mail client.
    fastify.get('/email/unsubscribe', limit, emailController.unsubscribe);
    fastify.post('/email/unsubscribe', limit, emailController.unsubscribe);
};

export default emailRoutes;
