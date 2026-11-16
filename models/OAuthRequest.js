const mongoose = require('mongoose');

const OAuthRequestSchema = new mongoose.Schema({
    challengeHash: { type: String, required: true, unique: true, index: true },
    codeHash: { type: String, required: true },
    clientId: { type: String, required: true, index: true },
    redirectUri: { type: String, required: true },
    scope: { type: String, default: 'profile' },
    codeChallenge: { type: String, default: null },
    codeChallengeMethod: { type: String, default: null },
    username: { type: String, required: true, index: true },
    device: { type: String, default: null },
    ip: { type: String, default: null },
    lang: { type: String, default: 'ru' },
    state: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    resendCount: { type: Number, default: 0 },
    lastSentAt: { type: Date, default: null },
    codeExpiresAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
    createdAt: { type: Date, default: Date.now }
}, { collection: 'oauth_requests' });

module.exports = mongoose.model('OAuthRequest', OAuthRequestSchema);
