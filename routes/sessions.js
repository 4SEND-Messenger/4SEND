const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/authenticateToken');
const User = require('../models/User');
const OAuthToken = require('../models/OAuthToken');
const { kickSessions, kickHashes } = require('../socket/kick');
const { revokeOAuthSession, revokeOAuthToken } = require('../services/auth');
const { hashToken } = require('../utils/oauth');

router.get('/api/sessions', authenticateToken, async (req, res) => {
    try {
        const currentHash = hashToken(req.token);
        const user = await User.findOne({ username: req.user.username }).lean();
        const sessions = (user.sessions || []).map(s => ({
            // Сам токен больше не отдаём: в базе лежит только хеш.
            // Для отзыва клиент присылает sessionId.
            token: null,
            sessionId: s.sessionId || null,
            kind: s.kind || 'messenger',
            clientId: s.clientId || null,
            clientName: s.clientName || null,
            scopes: s.scopes || [],
            device: s.device,
            ip: s.ip ? s.ip.replace(/\d+$/, 'xxx') : null,
            lastActive: s.lastActive,
            isCurrent: s.tokenHash === currentHash || s.token === req.token
        }));
        res.json(sessions);
    } catch { res.status(500).json([]); }
});

router.post('/api/sessions/revoke', authenticateToken, async (req, res) => {
    try {
        const token = req.body && req.body.token;
        const sessionId = req.body && req.body.sessionId;
        if (!token && !sessionId) return res.status(400).json({ error: 'Invalid session' });

        if (sessionId) {
            const user = await User.findOne({ username: req.user.username, 'sessions.sessionId': sessionId }).lean();
            const session = user && user.sessions.find(item => item.sessionId === sessionId);
            if (!session) return res.status(404).json({ error: 'Not found' });
            const sessionHash = session.tokenHash;
            await revokeOAuthSession(req.user.username, sessionId);
            if (sessionHash) kickHashes(req.user.username, value => value === sessionHash);
            else if (session.token) kickSessions(req.user.username, value => value === session.token);
        } else {
            await revokeOAuthToken(req.user.username, token);
            const tokenHash = hashToken(token);
            kickSessions(req.user.username, value => value === token);
            kickHashes(req.user.username, value => value === tokenHash);
        }

        res.json({ success: true });
    } catch { res.status(500).json({ error: 'Error' }); }
});

router.post('/api/sessions/revoke-all', authenticateToken, async (req, res) => {
    try {
        const currentHash = hashToken(req.token);
        const user = await User.findOne({ username: req.user.username }).lean();
        const removed = (user.sessions || []).filter(
            session => session.tokenHash !== currentHash && session.token !== req.token
        );
        const sessionIds = removed.map(session => session.sessionId).filter(Boolean);

        await User.updateOne(
            { username: req.user.username },
            { $pull: { sessions: { tokenHash: { $ne: currentHash } } } }
        );
        if (sessionIds.length > 0) {
            await OAuthToken.deleteMany({ username: req.user.username, sessionId: { $in: sessionIds } });
        }
        kickHashes(req.user.username, value => value !== currentHash);
        res.json({ success: true });
    } catch { res.status(500).json({ error: 'Error' }); }
});

module.exports = router;
