const { logError } = require('../utils/logError');
const { getIO } = require('./io');

// Отключает сокеты пользователя, у которых raw-токен проходит проверку.
// Используется в запросах, где у нас на руках сам JWT.
const kickSessions = (username, predicate) => {
    const io = getIO();
    if (!io || !username) return;
    for (const [, s] of io.sockets.sockets) {
        if (s.username !== username) continue;
        if (predicate && !predicate(s.authToken)) continue;
        try { s.emit('session_revoked'); } catch (e) { logError('socket/kick', e); }
        setTimeout(() => { try { s.disconnect(true); } catch (e) { logError('socket/kick', e); } }, 50);
    }
};

// То же самое, но по хешу токена. Нужно там, где raw-токена нет:
// чистка старых сессий, отзыв OAuth-приложения, удаление сессии по sessionId.
const kickHashes = (username, predicate) => {
    const io = getIO();
    if (!io || !username) return;
    for (const [, s] of io.sockets.sockets) {
        if (s.username !== username) continue;
        if (predicate && !predicate(s.authTokenHash)) continue;
        try { s.emit('session_revoked'); } catch (e) { logError('socket/kick', e); }
        setTimeout(() => { try { s.disconnect(true); } catch (e) { logError('socket/kick', e); } }, 50);
    }
};

module.exports = { kickSessions, kickHashes };
