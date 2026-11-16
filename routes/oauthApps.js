const express = require('express');
const router = express.Router();

const OAuthApp = require('../models/OAuthApp');
const { authenticateToken } = require('../middleware/authenticateToken');
const { securityLimiter } = require('../constants/limits');
const { revokeOAuthAppSessions } = require('../services/auth');
const {
    SCOPES,
    randomToken,
    hashToken,
    parseScopes,
    isAllowedRedirectUri
} = require('../utils/oauth');

const requireAdmin = (req, res, next) => {
    if (req.user && req.user.role === 'admin') return next();
    res.status(403).json({ error: 'Forbidden' });
};

const publicApp = (app) => ({
    name: app.name,
    clientId: app.clientId,
    redirectUris: app.redirectUris,
    scopes: app.scopes,
    website: app.website || null,
    public: Boolean(app.isPublic),
    active: Boolean(app.active),
    createdBy: app.createdBy || null,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt
});

const readName = (value) => (typeof value === 'string' ? value.trim().slice(0, 48) : '');

const readRedirectUris = (value) => {
    const source = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    const uris = [...new Set(source.map(item => String(item || '').trim()).filter(Boolean))];
    if (uris.length === 0 || uris.length > 10) return null;
    if (uris.some(uri => uri.length > 2048 || !isAllowedRedirectUri(uri))) return null;
    return uris;
};

const readWebsite = (value) => {
    if (value === undefined || value === null || value === '') return null;
    try {
        const url = new URL(String(value));
        if (!['http:', 'https:'].includes(url.protocol)) return undefined;
        return url.toString().slice(0, 512);
    } catch {
        return undefined;
    }
};

const readScopes = (value) => {
    const scopes = parseScopes(Array.isArray(value) ? value.join(' ') : value || 'profile');
    if (scopes.some(scope => !SCOPES[scope])) return null;
    return scopes;
};

const createClientId = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const clientId = `4send_${randomToken(18).replace(/[-_]/g, '')}`;
        if (!(await OAuthApp.exists({ clientId }))) return clientId;
    }
    return null;
};

router.get('/api/oauth/apps', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const apps = await OAuthApp.find({}).sort({ createdAt: -1 }).lean();
        res.json(apps.map(publicApp));
    } catch {
        res.status(500).json({ error: 'Error' });
    }
});

router.post('/api/oauth/apps', authenticateToken, requireAdmin, securityLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const name = readName(body.name);
        const redirectUris = readRedirectUris(body.redirectUris);
        const website = readWebsite(body.website);
        const scopes = readScopes(body.scopes);
        const isPublic = Boolean(body.public ?? body.isPublic);

        if (name.length < 2) return res.status(400).json({ error: 'Название приложения: от 2 до 48 символов' });
        if (!redirectUris) return res.status(400).json({ error: 'Укажите от 1 до 10 корректных redirect URI' });
        if (website === undefined) return res.status(400).json({ error: 'Некорректный сайт приложения' });
        if (!scopes) return res.status(400).json({ error: 'Неизвестное разрешение' });

        const clientId = await createClientId();
        if (!clientId) return res.status(500).json({ error: 'Не удалось создать client_id' });

        const clientSecret = isPublic ? null : `4s_${randomToken(36)}`;
        const now = new Date();
        const app = await OAuthApp.create({
            name,
            clientId,
            clientSecretHash: clientSecret ? hashToken(clientSecret) : null,
            redirectUris,
            scopes,
            website,
            isPublic,
            active: true,
            createdBy: req.user.username,
            createdAt: now,
            updatedAt: now
        });

        res.status(201).json({
            app: publicApp(app.toObject()),
            clientSecret
        });
    } catch {
        res.status(500).json({ error: 'Error' });
    }
});

router.patch('/api/oauth/apps/:clientId', authenticateToken, requireAdmin, securityLimiter, async (req, res) => {
    try {
        const app = await OAuthApp.findOne({ clientId: req.params.clientId });
        if (!app) return res.status(404).json({ error: 'Not found' });
        const body = req.body || {};

        if (body.name !== undefined) {
            const name = readName(body.name);
            if (name.length < 2) return res.status(400).json({ error: 'Название приложения: от 2 до 48 символов' });
            app.name = name;
        }
        if (body.redirectUris !== undefined) {
            const redirectUris = readRedirectUris(body.redirectUris);
            if (!redirectUris) return res.status(400).json({ error: 'Укажите от 1 до 10 корректных redirect URI' });
            app.redirectUris = redirectUris;
        }
        if (body.website !== undefined) {
            const website = readWebsite(body.website);
            if (website === undefined) return res.status(400).json({ error: 'Некорректный сайт приложения' });
            app.website = website;
        }
        if (body.scopes !== undefined) {
            const scopes = readScopes(body.scopes);
            if (!scopes) return res.status(400).json({ error: 'Неизвестное разрешение' });
            app.scopes = scopes;
        }
        if (body.active !== undefined) app.active = Boolean(body.active);

        app.updatedAt = new Date();
        await app.save();

        if (body.name !== undefined || body.active === false) {
            await Promise.all([
                require('../models/OAuthToken').updateMany({ clientId: app.clientId }, { $set: { clientName: app.name } }),
                require('../models/User').updateMany(
                    { 'sessions.clientId': app.clientId },
                    { $set: { 'sessions.$[session].clientName': app.name } },
                    { arrayFilters: [{ 'session.clientId': app.clientId }] }
                )
            ]);
        }
        if (body.active === false) await revokeOAuthAppSessions(app.clientId);

        res.json({ app: publicApp(app.toObject()) });
    } catch {
        res.status(500).json({ error: 'Error' });
    }
});

router.post('/api/oauth/apps/:clientId/rotate-secret', authenticateToken, requireAdmin, securityLimiter, async (req, res) => {
    try {
        const app = await OAuthApp.findOne({ clientId: req.params.clientId });
        if (!app) return res.status(404).json({ error: 'Not found' });
        if (app.isPublic) return res.status(400).json({ error: 'Публичный клиент не использует client_secret' });
        const clientSecret = `4s_${randomToken(36)}`;
        app.clientSecretHash = hashToken(clientSecret);
        app.updatedAt = new Date();
        await app.save();
        await revokeOAuthAppSessions(app.clientId);
        res.json({ clientSecret, app: publicApp(app.toObject()) });
    } catch {
        res.status(500).json({ error: 'Error' });
    }
});

router.delete('/api/oauth/apps/:clientId', authenticateToken, requireAdmin, securityLimiter, async (req, res) => {
    try {
        const app = await OAuthApp.findOne({ clientId: req.params.clientId });
        if (!app) return res.status(404).json({ error: 'Not found' });
        app.active = false;
        app.updatedAt = new Date();
        await app.save();
        await revokeOAuthAppSessions(app.clientId);
        res.json({ success: true });
    } catch {
        res.status(500).json({ error: 'Error' });
    }
});

module.exports = router;
