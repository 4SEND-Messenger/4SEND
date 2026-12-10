const rateLimit = require('express-rate-limit');

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

// Вход ограничиваем по логину: подмена IP (X-Forwarded-For) больше не помогает.
const loginUserLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `login:${String(req.body && req.body.username || '').trim().toLowerCase()}`,
    skip: (req) => !req.body || !req.body.username,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

// Защита от потока запросов с одного IP. Лимит выше, чем у логина,
// чтобы общий прокси не блокировал всех пользователей сразу.
const loginIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

// Проверка свободного логина. Без лимита это готовый перебор всех аккаунтов.
const checkUsernameLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `check:${req.user ? req.user.username : req.ip}`,
    message: { available: false, error: 'Слишком много проверок. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

// Запрос ключей шифрования. Без лимита чужие prekeys можно выжечь циклом.
const keyLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => `keys:${req.user ? req.user.username : req.ip}`,
    message: { error: 'Слишком много запросов ключей. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => req.ip,
    message: { error: 'Превышен лимит загрузки файлов. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const securityLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много попыток. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много AI запросов. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const oauthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => `${String(req.body && req.body.username || '').toLowerCase()}:${req.ip}`,
    message: { error: 'Слишком много попыток. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const oauthCodeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => `${String(req.body && req.body.challenge || '').slice(0, 24)}:${req.ip}`,
    message: { error: 'Слишком много попыток. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

const oauthTokenLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много запросов. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});

module.exports = {
    authLimiter,
    loginUserLimiter,
    loginIpLimiter,
    keyLimiter,
    checkUsernameLimiter,
    uploadLimiter,
    securityLimiter,
    aiLimiter,
    oauthLimiter,
    oauthCodeLimiter,
    oauthTokenLimiter
};
