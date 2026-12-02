const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema(
  {
    listingId: { type: Number, required: true },
    buyerId: { type: Number, required: true },
    sellerId: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now }
  },
  { bufferCommands: false }
);

conversationSchema.index({ listingId: 1, buyerId: 1 }, { unique: true });
conversationSchema.index({ buyerId: 1 });
conversationSchema.index({ sellerId: 1 });

module.exports = mongoose.model('Conversation', conversationSchema);
