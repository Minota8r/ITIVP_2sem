const { Server } = require('socket.io');

const { User } = require('../models');
const { verifyToken } = require('./middleware');
const { HttpError } = require('./errors');
const { chatError } = require('../mongo/chatDatabase');
const { isUserId, participantIds, ownConversation, sendMessage } = require('./chat');

const userRoom = (id) => 'user:' + id;
const chatRoom = (id) => 'chat:' + id;

module.exports = function attachChat(server, origin) {
  const io = new Server(server, {
    cors: { origin },
    allowRequest: (req, callback) => callback(null, !req.headers.origin || req.headers.origin === origin),
    maxHttpBufferSize: 16 * 1024
  });

  function notifyConversation(conversation) {
    io.to(participantIds(conversation).map(userRoom)).emit('chat:changed', {
      conversationId: String(conversation._id)
    });
  }

  function onlineUsers(room) {
    const socketIds = io.sockets.adapter.rooms.get(room) ?? [];
    return new Set(Array.from(socketIds, (id) => io.sockets.sockets.get(id)?.data.userId));
  }

  io.use(async (socket, next) => {
    try {
      const { id, exp } = verifyToken(socket.handshake.auth?.token);
      if (!isUserId(id) || !Number.isFinite(exp) || !(await User.findByPk(id, { attributes: ['id'] }))) {
        throw HttpError.unauthorized('Войдите в аккаунт доски объявлений');
      }

      socket.data.userId = id;
      socket.data.expiresAt = exp * 1000;
      next();
    } catch (error) {
      const failure = new Error(error.status === 401 ? error.message : 'Не удалось подключиться к чату');
      failure.data = { status: error.status ?? 500 };
      next(failure);
    }
  });

  io.on('connection', (socket) => {
    const { userId, expiresAt } = socket.data;
    let activeConversation;
    let selection = 0;

    socket.join(userRoom(userId));

    const expiration = setTimeout(() => {
      socket.emit('chat:auth-expired');
      socket.disconnect(true);
    }, Math.max(0, expiresAt - Date.now()));

    function leaveConversation() {
      if (!activeConversation) return;
      const conversationId = activeConversation;
      activeConversation = undefined;
      const room = chatRoom(conversationId);
      socket.leave(room);
      if (!onlineUsers(room).has(userId)) {
        io.to(room).emit('chat:presence', { conversationId, userId, online: false });
      }
    }

    function handle(event, handler) {
      socket.on(event, async (payload, acknowledge) => {
        if (typeof acknowledge !== 'function') return;

        try {
          if (Date.now() >= expiresAt) throw HttpError.unauthorized('Срок действия токена истёк');
          acknowledge({ ok: true, ...await handler(payload) });
        } catch (error) {
          const failure = chatError(error);
          if (!(failure instanceof HttpError)) console.error(error);
          acknowledge({
            ok: false,
            status: failure.status ?? 500,
            error: failure instanceof HttpError ? failure.message : 'Внутренняя ошибка сервера'
          });
        }
      });
    }

    handle('chat:join', async (payload) => {
      const pendingSelection = ++selection;
      const conversation = await ownConversation(payload?.conversationId, userId);
      if (!socket.connected || pendingSelection !== selection) throw HttpError.conflict('Диалог уже сменился');

      const conversationId = String(conversation._id);
      const room = chatRoom(conversationId);
      if (activeConversation !== conversationId) {
        leaveConversation();
        const alreadyOnline = onlineUsers(room).has(userId);
        socket.join(room);
        activeConversation = conversationId;
        if (!alreadyOnline) {
          socket.to(room).emit('chat:presence', { conversationId, userId, online: true });
        }
      }
      return { onlineUserIds: Array.from(onlineUsers(room)) };
    });

    handle('chat:leave', (payload) => {
      if (typeof payload?.conversationId === 'string') {
        ++selection;
        if (activeConversation === payload.conversationId) leaveConversation();
      }
    });

    handle('chat:send', async (payload) => {
      const conversation = await ownConversation(payload?.conversationId, userId);
      const conversationId = String(conversation._id);
      if (activeConversation !== conversationId) throw HttpError.conflict('Сначала откройте диалог');

      const message = await sendMessage(conversation, userId, payload);
      io.to(chatRoom(conversationId)).emit('chat:message', message);
      notifyConversation(conversation);
      return { message };
    });

    socket.on('disconnect', () => {
      clearTimeout(expiration);
      leaveConversation();
    });
  });

  return notifyConversation;
};
