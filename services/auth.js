const { logError } = require('../utils/logError');
const mongoose = require('mongoose');
const User = require('../models/User');
const Room = require('../models/Room');
const Message = require('../models/Message');
const Dialog = require('../models/Dialog');
const ChatAction = require('../models/ChatAction');
const Pin = require('../models/Pin');
const Reaction = require('../models/Reaction');
const { MAX_SESSIONS } = require('../constants/allowed');
const { extractCloudinaryId } = require('../utils/file');
const { hashToken, randomToken } = require('../utils/oauth');
const OAuthToken = require('../models/OAuthToken');
const OAuthRequest = require('../models/OAuthRequest');
const OAuthCode = require('../models/OAuthCode');
const cloudinary = require('../config/cloudinary');

const trimSessions = async (user) => {
    if (user.sessions.length < MAX_SESSIONS) return null;
    user.sessions.sort((a, b) => new Date(a.lastActive) - new Date(b.lastActive));
    const removed = user.sessions.shift();
    if (removed && removed.sessionId) {
        await OAuthToken.deleteOne({ sessionId: removed.sessionId }).catch(() => {});
    }
    return removed;
};

const addSession = async (username, token, device, ip) => {
    try {
        const user = await User.findOne({ username });
        if (!user) return;
        await trimSessions(user);
        user.sessions.push({
            tokenHash: hashToken(token),
            sessionId: randomToken(18),
            device,
            ip,
            lastActive: new Date(),
            kind: 'messenger'
        });
        await user.save();
    } catch (e) { logError('services/auth', e); }
};

const addOAuthSession = async ({ username, token, sessionId, device, ip, clientId, clientName, scopes }) => {
    try {
        const user = await User.findOne({ username });
        if (!user) return false;
        const removed = await trimSessions(user);
        user.sessions.push({
            tokenHash: hashToken(token),
            sessionId,
            device,
            ip,
            lastActive: new Date(),
            kind: 'oauth',
            clientId,
            clientName,
            scopes
        });
        await user.save();
        if (removed) {
            const { kickHashes } = require('../socket/kick');
            kickHashes(username, value => value === removed.tokenHash);
        }
        return true;
    } catch {
        return false;
    }
};

const rotateOAuthSession = async (username, sessionId, token) => {
    try {
        const result = await User.updateOne(
            { username, 'sessions.sessionId': sessionId },
            { $set: { 'sessions.$.tokenHash': hashToken(token), 'sessions.$.lastActive': new Date() } }
        );
        return result.modifiedCount > 0;
    } catch {
        return false;
    }
};

const revokeOAuthSession = async (username, sessionId) => {
    try {
        await User.updateOne({ username }, { $pull: { sessions: { sessionId } } });
        await OAuthToken.deleteMany({ username, sessionId });
    } catch (e) { logError('services/auth', e); }
};

const revokeOAuthToken = async (username, token) => {
    try {
        const tokenHash = hashToken(token);
        const user = await User.findOne({ username, 'sessions.tokenHash': tokenHash }).lean();
        const session = user && user.sessions.find(item => item.tokenHash === tokenHash);
        await User.updateOne({ username }, { $pull: { sessions: { tokenHash } } });
        if (session && session.sessionId) {
            await OAuthToken.deleteMany({ username, sessionId: session.sessionId });
        } else {
            await OAuthToken.deleteOne({ accessTokenHash: hashToken(token) });
        }
    } catch (e) { logError('services/auth', e); }
};

const revokeOAuthTokens = async (username, clientId = null) => {
    try {
        const query = { username };
        if (clientId) query.clientId = clientId;
        const user = await User.findOne({ username }).lean();
        const sessions = user ? user.sessions.filter(item => item.kind === 'oauth' && (!clientId || item.clientId === clientId)) : [];
        if (sessions.length > 0) {
            const sessionIds = sessions.map(item => item.sessionId).filter(Boolean);
            await User.updateOne({ username }, { $pull: { sessions: { kind: 'oauth', ...(clientId ? { clientId } : {}) } } });
            if (sessionIds.length > 0) await OAuthToken.deleteMany({ username, sessionId: { $in: sessionIds } });
        }
        await OAuthToken.deleteMany(query);
    } catch (e) { logError('services/auth', e); }
};

const revokeOAuthAppSessions = async (clientId) => {
    try {
        const users = await User.find({ 'sessions.clientId': clientId }).select('username sessions').lean();
        const { kickHashes } = require('../socket/kick');
        for (const user of users) {
            const hashes = new Set(user.sessions.filter(item => item.clientId === clientId).map(item => item.tokenHash));
            await User.updateOne({ username: user.username }, { $pull: { sessions: { clientId } } });
            kickHashes(user.username, hash => hashes.has(hash));
        }
        await Promise.all([
            OAuthToken.deleteMany({ clientId }),
            OAuthCode.deleteMany({ clientId }),
            OAuthRequest.deleteMany({ clientId })
        ]);
    } catch (e) { logError('services/auth', e); }
};

const nukeUserAccount = async (username) => {
    try {
        const user = await User.findOne({ username }).lean();
        if (!user) return false;

        const BlackList = require('../models/BlackList');
        const myRooms = await Room.find({ owner: username }).lean();
        const myRoomIds = myRooms.map(r => r.roomId);

        const msgsWithFiles = await Message.find({
            sender: username,
            $or: [
                { fileUrl: { $nin: [null, '', 'dummy'] } },
                { fileUrls: { $not: { $size: 0 } } }
            ]
        }).lean();

        const urlsToDelete = new Set();
        if (user.avatar && user.avatar.includes('cloudinary.com')) urlsToDelete.add(user.avatar);
        myRooms.forEach(r => { if (r.avatar && r.avatar.includes('cloudinary.com')) urlsToDelete.add(r.avatar); });
        msgsWithFiles.forEach(m => {
            if (m.fileUrl && m.fileUrl.includes('cloudinary.com')) urlsToDelete.add(m.fileUrl);
            if (m.fileUrls && m.fileUrls.length > 0) {
                m.fileUrls.forEach(u => { if (u.includes('cloudinary.com')) urlsToDelete.add(u); });
            }
        });

        const deletePromises = Array.from(urlsToDelete).map(url => {
            const publicId = extractCloudinaryId(url);
            if (publicId) {
                const resourceType = url.match(/\.(mp4|webm|mov|mp3|wav|ogg|m4a)$/i) ? 'video' : 'image';
                return cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(() => {});
            }
            return Promise.resolve();
        });

        await Promise.all([
            ...deletePromises,
            Message.deleteMany({ $or: [{ sender: username }, { receiver: username }] }),
            Dialog.deleteMany({ participants: username }),
            ChatAction.deleteMany({ $or: [{ user: username }, { contact: username }] }),
            Room.updateMany({ members: username }, { $pull: { members: username } }),
            Room.updateMany({ joinRequests: username }, { $pull: { joinRequests: username } }),
            Pin.deleteMany({ pinner_id: username }),
            Reaction.deleteMany({ user: username }),
            BlackList.deleteMany({ $or: [{ user_id: username }, { blocked_id: username }] }),
            OAuthToken.deleteMany({ username }),
            OAuthRequest.deleteMany({ username }),
            OAuthCode.deleteMany({ username }),
            mongoose.connection.db.collection('sessions').deleteMany({ session: { $regex: '"username":"' + username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"' } }).catch(() => {})
        ]);

        if (myRoomIds.length > 0) {
            await Promise.all([
                Room.deleteMany({ owner: username }),
                Message.deleteMany({ receiver: { $in: myRoomIds } }),
                Pin.deleteMany({ chat_id: { $in: myRoomIds } })
            ]);
        }

        await User.deleteOne({ username });
        return true;
    } catch (err) {
        return false;
    }
};

module.exports = {
    addSession,
    addOAuthSession,
    rotateOAuthSession,
    revokeOAuthSession,
    revokeOAuthToken,
    revokeOAuthTokens,
    revokeOAuthAppSessions,
    nukeUserAccount
};
