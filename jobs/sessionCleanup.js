const User = require('../models/User');
const OAuthToken = require('../models/OAuthToken');
const { kickHashes } = require('../socket/kick');

const startSessionCleanupJob = () => {
    setInterval(async () => {
        try {
            const users = await User.find({ "sessions.0": { $exists: true } }).lean();
            const now = new Date();

            for (const u of users) {
                const limitDays = u.autoLogoutDays || 7;
                const limitMs = limitDays * 24 * 60 * 60 * 1000;

                const expired = u.sessions.filter(s => (now - new Date(s.lastActive)) >= limitMs);
                if (!expired.length) continue;

                const expiredSet = new Set(expired);
                const expiredHashes = new Set(expired.map(s => s.tokenHash).filter(Boolean));
                const expiredSessionIds = expired.map(s => s.sessionId).filter(Boolean);
                const validSessions = u.sessions.filter(s => !expiredSet.has(s));
                await User.updateOne({ _id: u._id }, { $set: { sessions: validSessions } });
                if (expiredSessionIds.length > 0) {
                    await OAuthToken.deleteMany({ username: u.username, sessionId: { $in: expiredSessionIds } });
                }
                kickHashes(u.username, h => expiredHashes.has(h));
            }
        } catch (err) {
            console.error('[sessionCleanup]', err);
        }
    }, 60 * 60 * 1000);
};

module.exports = { startSessionCleanupJob };
