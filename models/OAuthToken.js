const mongoose = require('mongoose');

const OAuthTokenSchema = new mongoose.Schema({
    accessTokenHash: { type: String, required: true, unique: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true, index: true },
    sessionId: { type: String, required: true, index: true },
    username: { type: String, required: true, index: true },
    clientId: { type: String, required: true, index: true },
    clientName: { type: String, required: true },
    scope: { type: String, default: 'profile' },
    accessExpiresAt: { type: Date, required: true },
    refreshExpiresAt: { type: Date, required: true, expires: 0 },
    revokedAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
}, { collection: 'oauth_tokens' });

module.exports = mongoose.model('OAuthToken', OAuthTokenSchema);
