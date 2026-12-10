const BlackList = require('../models/BlackList');

// Проверка блокировки нужна и в событиях сокета (звонок, файл, e2ee),
// а это частые события. Держим короткий кеш, чтобы не бить в базу каждый раз.
const CACHE_TTL_MS = 15 * 1000;
const CACHE_MAX = 10000;
const cache = new Map();

const cacheKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const isBlockedBetween = async (a, b) => {
    if (!a || !b || a === b) return false;
    const key = cacheKey(a, b);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < CACHE_TTL_MS) return hit.blocked;

    let blocked = false;
    try {
        const found = await BlackList.findOne({
            $or: [
                { user_id: a, blocked_id: b },
                { user_id: b, blocked_id: a }
            ]
        }).lean();
        blocked = !!found;
    } catch {
        blocked = false;
    }

    if (cache.size >= CACHE_MAX) {
        for (const [k, v] of cache) {
            if (now - v.at >= CACHE_TTL_MS) cache.delete(k);
        }
    }
    cache.set(key, { blocked, at: now });
    return blocked;
};

// Вызывать после смены блокировки, чтобы новое состояние применилось сразу.
const invalidateBlockCache = () => cache.clear();

module.exports = { isBlockedBetween, invalidateBlockCache };
