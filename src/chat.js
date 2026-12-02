const mongoose = require('mongoose');

const { Listing, User } = require('../models');
const Conversation = require('../mongo/models/Conversation');
const Message = require('../mongo/models/Message');
const { ensureChatDatabase } = require('../mongo/chatDatabase');
const { HttpError } = require('./errors');

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missingListing = 'Объявление удалено';

function isUserId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

function participantIds(conversation) {
  return [conversation.buyerId, conversation.sellerId];
}

function messageData(message) {
  return {
    id: String(message._id),
    conversationId: String(message.conversationId),
    senderId: message.senderId,
    text: message.text,
    createdAt: message.createdAt
  };
}

function conversationData(conversation, userId, listing, peer, lastActivityAt) {
  return {
    id: String(conversation._id),
    listingId: conversation.listingId,
    listingTitle: listing?.title ?? missingListing,
    listingAvailable: Boolean(listing),
    peer: { id: peer?.id ?? participantIds(conversation).find((id) => id !== userId), name: peer?.name ?? 'Пользователь' },
    lastActivityAt: lastActivityAt ?? conversation.createdAt
  };
}

async function openConversation(listingId, buyerId) {
  if (!isUserId(listingId)) throw HttpError.badRequest('Укажите числовой ID объявления');

  const listing = await Listing.findByPk(listingId, { attributes: ['id', 'title', 'userId'] });
  if (!listing) throw HttpError.notFound('Объявление не найдено');
  if (listing.userId === buyerId) throw HttpError.badRequest('Нельзя написать самому себе');

  await ensureChatDatabase();
  const filter = { listingId, buyerId };
  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      filter,
      { $setOnInsert: { sellerId: listing.userId } },
      { upsert: true, returnDocument: 'after' }
    ).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    conversation = await Conversation.findOne(filter).lean();
  }

  const seller = await User.findByPk(listing.userId, { attributes: ['id', 'name'] });
  return { conversation, summary: conversationData(conversation, buyerId, listing, seller) };
}

async function listConversations(userId) {
  await ensureChatDatabase();
  const conversations = await Conversation.find({ $or: [{ buyerId: userId }, { sellerId: userId }] }).lean();
  if (conversations.length === 0) return [];

  const listingIds = conversations.map(({ listingId }) => listingId);
  const peerIds = conversations.map((conversation) => participantIds(conversation).find((id) => id !== userId));
  const [listings, users, activity] = await Promise.all([
    Listing.findAll({ where: { id: listingIds }, attributes: ['id', 'title'], raw: true }),
    User.findAll({ where: { id: peerIds }, attributes: ['id', 'name'], raw: true }),
    Message.aggregate([
      { $match: { conversationId: { $in: conversations.map(({ _id }) => _id) } } },
      { $group: { _id: '$conversationId', lastActivityAt: { $max: '$createdAt' } } }
    ])
  ]);
  const listingById = new Map(listings.map((item) => [item.id, item]));
  const userById = new Map(users.map((item) => [item.id, item]));
  const activityById = new Map(activity.map((item) => [String(item._id), item.lastActivityAt]));

  return conversations
    .map((conversation, index) => conversationData(
      conversation, userId, listingById.get(conversation.listingId), userById.get(peerIds[index]),
      activityById.get(String(conversation._id))
    ))
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.id.localeCompare(b.id));
}

async function ownConversation(id, userId) {
  if (typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id)) {
    throw HttpError.badRequest('Некорректный ID диалога');
  }

  await ensureChatDatabase();
  const conversation = await Conversation.findById(id).lean();
  if (!conversation) throw HttpError.notFound('Диалог не найден');
  if (!participantIds(conversation).includes(userId)) {
    throw HttpError.forbidden('Диалог доступен только его участникам');
  }
  return conversation;
}

async function conversationHistory(id, userId) {
  const conversation = await ownConversation(id, userId);
  const messages = await Message.find({ conversationId: conversation._id }).sort({ createdAt: 1, _id: 1 }).lean();
  return messages.map(messageData);
}

async function sendMessage(conversation, senderId, payload) {
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text || text.length > 2000) throw HttpError.badRequest('Введите от 1 до 2000 символов');

  const { clientMessageId } = payload;
  if (typeof clientMessageId !== 'string' || !MESSAGE_ID.test(clientMessageId)) {
    throw HttpError.badRequest('Некорректный ID сообщения');
  }

  const filter = { conversationId: conversation._id, senderId, clientMessageId };
  const saved = await Message.findOne(filter).lean();
  if (saved) return messageData(saved);
  if (!(await Listing.findByPk(conversation.listingId, { attributes: ['id'] }))) {
    throw HttpError.conflict('Объявление удалено. История доступна для чтения');
  }

  try {
    const message = await Message.findOneAndUpdate(
      filter, { $setOnInsert: { text } }, { upsert: true, returnDocument: 'after', runValidators: true }
    ).lean();
    return messageData(message);
  } catch (error) {
    if (error.code !== 11000) throw error;
    return messageData(await Message.findOne(filter).lean());
  }
}

module.exports = {
  isUserId, participantIds, openConversation, listConversations, ownConversation, conversationHistory, sendMessage
};
