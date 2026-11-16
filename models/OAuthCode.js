const mongoose = require('mongoose');

const OAuthCodeSchema = new mongoose.Schema({
    codeHash: { type: String, required: true, unique: true, index: true },
    clientId: { type: String, required: true, index: true },
    redirectUri: { type: String, required: true },
    scope: { type: String, default: 'profile' },
    codeChallenge: { type: String, default: null },
    codeChallengeMethod: { type: String, default: null },
    username: { type: String, required: true, index: true },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, expires: 0 },
    createdAt: { type: Date, default: Date.now }
}, { collection: 'oauth_codes' });

module.exports = mongoose.model('OAuthCode', OAuthCodeSchema);
