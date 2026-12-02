const { Router } = require('express');

const { authenticate } = require('./middleware');
const { HttpError } = require('./errors');
const { chatError } = require('../mongo/chatDatabase');
const { isUserId, openConversation, listConversations, conversationHistory } = require('./chat');

module.exports = function conversations(notifyConversation) {
  const router = Router();

  router.use(authenticate, (req, res, next) => {
    if (!isUserId(req.user.id)) throw HttpError.unauthorized('Войдите в аккаунт доски объявлений');
    next();
  });

  router.get('/', async (req, res) => {
    res.json(await listConversations(req.user.id));
  });

  router.post('/', async (req, res) => {
    const { conversation, summary } = await openConversation(req.body?.listingId, req.user.id);
    notifyConversation(conversation);
    res.json(summary);
  });

  router.get('/:id/messages', async (req, res) => {
    res.json(await conversationHistory(req.params.id, req.user.id));
  });

  router.use((error, req, res, next) => next(chatError(error)));
  return router;
};
