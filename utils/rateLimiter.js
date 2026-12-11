const socketRateLimits = new Map();
const socketTypingLimits = new Map();

const WINDOW_MS = 1000;
const MAX_EVENTS = 30;
const MAX_TYPING_EVENTS = 20;

const recentCount = (map, key, now) => {
    const list = map.get(key) || [];
    const recent = list.filter(t => now - t < WINDOW_MS);
    map.set(key, recent);
    return recent;
};




const createSocketRateLimiter = (socket, sanitizeMongo) => {
    return (packet, next) => {
        if (packet[1] && typeof packet[1] === 'object') {
            sanitizeMongo(packet[1]);
        }
        const rlKey = socket.username ? socket.username.toLowerCase() : socket.id;
        const now = Date.now();
        const isTyping = packet[0] === 'typing';
        const map = isTyping ? socketTypingLimits : socketRateLimits;
        const max = isTyping ? MAX_TYPING_EVENTS : MAX_EVENTS;
        const recent = recentCount(map, rlKey, now);
        if (recent.length >= max) return next(new Error('Rate limit exceeded'));
        recent.push(now);
        next();
    };
};

const cleanupSocketRateLimit = (key) => {
    socketRateLimits.delete(key);
    socketTypingLimits.delete(key);
};

module.exports = { socketRateLimits, createSocketRateLimiter, cleanupSocketRateLimit };
