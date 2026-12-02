const mongoose = require('mongoose');

const { HttpError } = require('../src/errors');
const Conversation = require('./models/Conversation');
const Message = require('./models/Message');

let connection;

function unavailable() {
  return new HttpError(503, 'Хранилище сообщений временно недоступно');
}

async function ensureChatDatabase() {
  if (!process.env.MONGO_URI) throw unavailable();

  if (!connection) {
    connection = mongoose
      .connect(process.env.MONGO_URI, { dbName: 'board_chat', autoIndex: false, serverSelectionTimeoutMS: 3000 })
      .then(async () => {
        await Promise.all([Conversation.createIndexes(), Message.createIndexes()]);
      })
      .catch(() => {
        connection = undefined;
        throw unavailable();
      });
  }

  await connection;
  if (mongoose.connection.readyState !== 1) throw unavailable();
}

function chatError(error) {
  if (
    (error.name === 'MongooseError' && mongoose.connection.readyState !== 1) ||
    ['MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoServerSelectionError', 'MongoNotConnectedError'].includes(error.name)
  ) {
    return unavailable();
  }
  return error;
}

module.exports = { ensureChatDatabase, chatError };
