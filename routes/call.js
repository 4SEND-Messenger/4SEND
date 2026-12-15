const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { authenticateToken } = require('../middleware/authenticateToken');

const DEFAULT_STUN_URLS = [
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
    'stun:stun2.l.google.com:19302',
    'stun:stun3.l.google.com:19302',
    'stun:stun4.l.google.com:19302',
    'stun:stun.cloudflare.com:3478',
    'stun:stun.services.mozilla.com:3478',
    'stun:stunserver.stunprotocol.org:3478'
];

const parseList = (raw) => String(raw || '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean);

const getTtl = () => {
    const parsed = parseInt(process.env.TURN_TTL_SEC, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 3600;
};

const buildIceServers = (username) => {
    const envStun = parseList(process.env.STUN_URLS);
    const stunUrls = envStun.length > 0 ? envStun : DEFAULT_STUN_URLS;
    const turnUrls = parseList(process.env.TURN_URLS);
    const iceServers = [{ urls: stunUrls }];
    if (turnUrls.length === 0) return { iceServers, ttl: 0 };

    const ttl = getTtl();
    const turnSecret = String(process.env.TURN_SECRET || '');
    const staticUser = String(process.env.TURN_USERNAME || '');
    const staticCredential = String(process.env.TURN_CREDENTIAL || '');

    if (turnSecret) {
        const expiry = Math.floor(Date.now() / 1000) + ttl;
        const turnUsername = `${expiry}:${username}`;
        const credential = crypto.createHmac('sha1', turnSecret).update(turnUsername).digest('base64');
        iceServers.push({ urls: turnUrls, username: turnUsername, credential });
        return { iceServers, ttl };
    }
    if (staticUser && staticCredential) {
        iceServers.push({ urls: turnUrls, username: staticUser, credential: staticCredential });
        return { iceServers, ttl };
    }
    return { iceServers, ttl: 0 };
};

router.get('/api/call-config', authenticateToken, (req, res) => {
    try {
        const username = String(req.user?.username || '').toLowerCase();
        const payload = buildIceServers(username);
        res.set('Cache-Control', 'no-store');
        res.json(payload);
    } catch {
        res.status(500).json({ iceServers: [{ urls: DEFAULT_STUN_URLS }], ttl: 0 });
    }
});

module.exports = router;
