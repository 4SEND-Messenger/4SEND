const crypto = require('crypto');
const Message = require('../../models/Message');
const Dialog = require('../../models/Dialog');
const { getDialogId } = require('../../utils/dialog');
const { checkServerPrivacy } = require('../../middleware/privacyWrapper');
const { getIO } = require('../io');
const { isSystemBot } = require('../../utils/systemBots');
const { isBlockedBetween } = require('../../utils/blockGuard');

const RING_TIMEOUT_MS = 30000;
const RECONNECT_GRACE_MS = Math.max(1000, parseInt(process.env.CALL_RECONNECT_GRACE_MS, 10) || 10000);
const MAX_SIGNAL_BYTES = 100000;
const RING_FILES = new Set(['calling.mp3', 'calling2.mp3']);
const USERNAME_RE = /^[a-z]{4,20}$/;

const calls = new Map();
const userCalls = new Map();
const callTimeouts = new Map();

const normalizeName = (value) => String(value || '').trim().toLowerCase();

const getSessionForUser = (username) => {
    const me = normalizeName(username);
    const callId = userCalls.get(me);
    return callId ? calls.get(callId) || null : null;
};

const clearGraceTimer = (session, side) => {
    const timer = session.graceTimers[side];
    if (timer) {
        clearTimeout(timer);
        session.graceTimers[side] = null;
    }
};

const removeSession = (session) => {
    if (!session || session.removed) return false;
    session.removed = true;
    calls.delete(session.id);
    if (userCalls.get(session.caller) === session.id) userCalls.delete(session.caller);
    if (userCalls.get(session.callee) === session.id) userCalls.delete(session.callee);
    const timer = callTimeouts.get(session.id);
    if (timer) {
        clearTimeout(timer);
        callTimeouts.delete(session.id);
    }
    clearGraceTimer(session, 'caller');
    clearGraceTimer(session, 'callee');
    return true;
};

const emitCallEnded = (session) => {
    const io = getIO();
    if (!io) return;
    io.to(session.caller).to(session.callee).emit('call_ended');
};

const recordCallHistory = async (session, callType, callDuration) => {
    const caller = session.caller;
    const receiver = session.callee;
    const dialogId = getDialogId(caller, receiver);
    const ts = new Date();
    const duration = Math.max(0, Number(callDuration) || 0);
    const withVideo = !!session.withVideo;
    const newMsgDoc = await Message.create({
        dialog_id: dialogId,
        sender: caller,
        receiver,
        text: '',
        isService: true,
        is_read: false,
        read_by: [caller],
        callType,
        callDuration: duration,
        callWithVideo: withVideo,
        timestamp: ts
    });
    await Dialog.findOneAndUpdate(
        { dialog_id: dialogId },
        {
            $set: {
                participants: [caller, receiver],
                lastSender: caller,
                lastMessageTimestamp: ts,
                lastMessageText: '',
                lastCallType: callType,
                lastCallDuration: duration,
                lastCallWithVideo: withVideo
            }
        },
        { upsert: true }
    );
    const finalData = {
        id: newMsgDoc._id.toString(),
        sender: caller,
        receiver,
        text: '',
        isService: true,
        callType,
        callDuration: duration,
        callWithVideo: withVideo,
        timestamp: newMsgDoc.timestamp,
        is_read: false
    };
    const io = getIO();
    if (io) {
        io.to(caller).to(receiver).emit('new_message', finalData);
        io.to(caller).to(receiver).emit('update_chat_list');
    }
};

const computeDuration = (session, fallback) => {
    if (session.status !== 'active') return 0;
    if (session.answeredAt) {
        return Math.max(0, Math.round((Date.now() - session.answeredAt) / 1000));
    }
    const parsed = parseInt(fallback, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const scheduleRingTimeout = (session) => {
    const timer = setTimeout(() => {
        if (!session || session.removed || session.status !== 'ringing') return;
        if (!removeSession(session)) return;
        emitCallEnded(session);
        recordCallHistory(session, 'missed', 0).catch(() => {});
    }, RING_TIMEOUT_MS);
    callTimeouts.set(session.id, timer);
};

const handleCallRequest = async (socket, data) => {
    if (!data || typeof data.target !== 'string' || !socket.username) return;
    const caller = normalizeName(socket.username);
    const target = normalizeName(data.target);
    if (!target || caller === target) return;
    if (isSystemBot(target)) return socket.emit('call_error', { reason: 'unavailable' });
    if (!USERNAME_RE.test(target)) return socket.emit('call_error', { reason: 'unavailable' });
    if (await isBlockedBetween(caller, target)) return socket.emit('call_error', { reason: 'blocked' });
    if (!checkServerPrivacy(target, caller, 'calls')) return socket.emit('call_error', { reason: 'privacy' });
    if (userCalls.has(caller) || userCalls.has(target)) return socket.emit('call_error', { reason: 'busy' });

    const rawRingFile = typeof data.ringFile === 'string' ? data.ringFile : '';
    const ringFile = RING_FILES.has(rawRingFile) ? rawRingFile : 'calling.mp3';
    const session = {
        id: crypto.randomBytes(12).toString('hex'),
        caller,
        callee: target,
        withVideo: !!data.withVideo,
        status: 'ringing',
        ringFile,
        createdAt: Date.now(),
        answeredAt: null,
        answeredSocketId: null,
        removed: false,
        disconnected: { caller: false, callee: false },
        graceTimers: { caller: null, callee: null }
    };
    calls.set(session.id, session);
    userCalls.set(caller, session.id);
    userCalls.set(target, session.id);
    scheduleRingTimeout(session);

    const io = getIO();
    if (io) {
        io.to(target).emit('call_incoming', {
            caller: session.caller,
            withVideo: session.withVideo,
            ringFile: session.ringFile,
            callId: session.id
        });
    }
};

const handleCallResponse = async (socket, data) => {
    if (!data || typeof data.target !== 'string' || typeof data.answer !== 'string' || !socket.username) return;
    const answer = data.answer;
    if (answer !== 'accepted' && answer !== 'rejected' && answer !== 'busy') return;
    const callee = normalizeName(socket.username);
    const caller = normalizeName(data.target);
    const session = getSessionForUser(callee);
    if (!session || session.status !== 'ringing' || session.caller !== caller || session.callee !== callee) return;

    const io = getIO();
    if (answer === 'accepted') {
        const timer = callTimeouts.get(session.id);
        if (timer) {
            clearTimeout(timer);
            callTimeouts.delete(session.id);
        }
        session.status = 'active';
        session.answeredAt = Date.now();
        session.answeredSocketId = socket.id;
        if (io) {
            io.to(session.caller).emit('call_answered', { answer });
            socket.to(session.callee).emit('call_taken');
        }
        return;
    }

    if (!removeSession(session)) return;
    if (io) {
        io.to(session.caller).emit('call_answered', { answer });
        socket.to(session.callee).emit('call_taken');
    }
    const callType = answer === 'rejected' ? 'rejected' : 'missed';
    recordCallHistory(session, callType, 0).catch(() => {});
};

const handleWebrtcSignal = (socket, data) => {
    if (!data || typeof data.target !== 'string' || !socket.username) return;
    const me = normalizeName(socket.username);
    const target = normalizeName(data.target);
    const signal = data.signal;
    if (!target || !signal || typeof signal !== 'object') return;
    let encoded;
    try {
        encoded = JSON.stringify(signal);
    } catch {
        return;
    }
    if (!encoded || encoded.length > MAX_SIGNAL_BYTES) return;
    const session = getSessionForUser(me);
    if (!session || session.removed) return;
    const other = session.caller === me ? session.callee : session.caller;
    if (other !== target) return;
    const io = getIO();
    if (!io) return;
    io.to(other).emit('webrtc_signal', { sender: socket.username || me, signal });
};

const handleCallEnd = async (socket, data) => {
    if (!socket.username) return;
    const me = normalizeName(socket.username);
    const session = getSessionForUser(me);
    if (!session || session.removed) return;
    const rawTarget = data && typeof data.target === 'string' ? normalizeName(data.target) : '';
    const other = session.caller === me ? session.callee : session.caller;
    if (rawTarget && rawTarget !== other && rawTarget !== me) return;
    if (rawTarget === me) return;

    const wasActive = session.status === 'active';
    const wasCallee = session.callee === me;
    const duration = computeDuration(session, data && data.callDuration);
    const callType = wasActive ? 'outgoing' : (wasCallee ? 'rejected' : 'missed');

    if (!removeSession(session)) return;
    const io = getIO();
    if (io) {
        io.to(other).emit('call_ended');
        socket.to(me).emit('call_ended');
        if (!wasActive && wasCallee) socket.to(session.callee).emit('call_taken');
    }
    await recordCallHistory(session, callType, duration).catch(() => {});
};

const startDisconnectGrace = (session, side) => {
    if (!session || session.removed || session.status !== 'active') return;
    if (session.disconnected[side] && session.graceTimers[side]) return;
    session.disconnected[side] = true;
    clearGraceTimer(session, side);
    session.graceTimers[side] = setTimeout(() => {
        session.graceTimers[side] = null;
        if (session.removed || session.status !== 'active' || !session.disconnected[side]) return;
        const duration = computeDuration(session);
        if (!removeSession(session)) return;
        emitCallEnded(session);
        recordCallHistory(session, 'outgoing', duration).catch(() => {});
    }, RECONNECT_GRACE_MS);
};

const resumeCallForUser = (username) => {
    const me = normalizeName(username);
    const session = getSessionForUser(me);
    if (!session || session.status !== 'active') return;
    const side = session.caller === me ? 'caller' : (session.callee === me ? 'callee' : null);
    if (!side) return;
    if (session.disconnected[side] || session.graceTimers[side]) {
        session.disconnected[side] = false;
        clearGraceTimer(session, side);
    }
};

const cleanupCallForUser = (username) => {
    const me = normalizeName(username);
    const session = getSessionForUser(me);
    if (!session || session.removed) return;
    if (session.status === 'ringing') {
        if (!removeSession(session)) return;
        emitCallEnded(session);
        recordCallHistory(session, 'missed', 0).catch(() => {});
        return;
    }
    const side = session.caller === me ? 'caller' : 'callee';
    startDisconnectGrace(session, side);
};

const getCallState = () => ({ callTimeouts, activeCalls: userCalls, userCalls, calls });

module.exports = {
    handleCallRequest,
    handleCallResponse,
    handleWebrtcSignal,
    handleCallEnd,
    cleanupCallForUser,
    resumeCallForUser,
    getCallState,
    callTimeouts
};
