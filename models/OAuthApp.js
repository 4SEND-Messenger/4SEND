const mongoose = require('mongoose');

const OAuthAppSchema = new mongoose.Schema({
    name: { type: String, required: true, maxlength: 48 },
    clientId: { type: String, required: true, unique: true, index: true },
    clientSecretHash: { type: String, default: null },
    redirectUris: { type: [String], default: [] },
    scopes: { type: [String], default: ['profile'] },
    website: { type: String, default: null },
    isPublic: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    createdBy: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
}, { collection: 'oauth_apps' });

module.exports = mongoose.model('OAuthApp', OAuthAppSchema);
