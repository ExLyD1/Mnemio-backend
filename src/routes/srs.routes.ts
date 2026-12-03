import type { FastifyInstance } from 'fastify';
import * as srsController from '../controllers/srs.controller.js';

const srsRoutes = async (fastify: FastifyInstance) => {
    fastify.addHook('preHandler', fastify.authenticate);

    fastify.post('/srs/rate', srsController.rate);
    fastify.get('/srs/due', srsController.due);
    fastify.get('/srs/queue', srsController.queue);
    fastify.get('/srs/progress', srsController.progress);
    fastify.delete('/srs/decks/:deckId/progress', srsController.resetDeck);
};

export default srsRoutes;
