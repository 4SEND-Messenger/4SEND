const rateLimit = require('express-rate-limit');

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});


const loginUserLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `login:${String(req.body && req.body.username || '').trim().toLowerCase()}`,
    skip: (req) => !req.body || !req.body.username,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});



const loginIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    keyGenerator: (req) => req.ip,
    message: { error: 'Слишком много попыток входа. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});


const checkUsernameLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `check:${req.user ? req.user.username : req.ip}`,
    message: { available: false, error: 'Слишком много проверок. Попробуйте позже.' },
    standardHeaders: true,
    legacyHeaders: false
});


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


const reportLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => `report:${req.user ? req.user.username : req.ip}`,
    message: { error: 'Слишком много отчётов. Попробуйте позже.' },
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
    oauthTokenLimiter,
    reportLimiter
};
