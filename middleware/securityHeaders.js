const corsHeaders = (req, res, next) => {
    // Токен передаётся в заголовке Authorization, а не в cookie,
    // поэтому * не даёт чужому сайту доступа к аккаунту без токена.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Language');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
};

const securityHeaders = (req, res, next) => {
    res.removeHeader('X-Powered-By');
    res.removeHeader('Server');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    next();
};

// WebSocket разрешаем только на свой хост. Раньше стояло "wss:", и это
// разрешало соединение с любым сервером (удобно для вывода данных).
const buildWsOrigin = () => {
    const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (!base) return '';
    try {
        const url = new URL(base);
        return `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`;
    } catch {
        return '';
    }
};

// Часть браузеров (старые Safari) не считает 'self' разрешением на WebSocket.
// Поэтому адрес ws добавляем явно: из PUBLIC_BASE_URL или из самого запроса.
const buildWsOriginFromRequest = (req) => {
    const host = req.get('host');
    if (!host) return '';
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    return `${secure ? 'wss' : 'ws'}://${host}`;
};

const buildCsp = (extraWsOrigin = '') => {
    const connectSrc = [
        "'self'",
        'https://res.cloudinary.com',
        'https://fcm.googleapis.com',
        'https://fcmregistrations.googleapis.com',
        'https://firebaseinstallations.googleapis.com',
        'https://www.googleapis.com',
        buildWsOrigin(),
        extraWsOrigin
    ].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(' ');

    return [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://res.cloudinary.com",
        "media-src 'self' https://res.cloudinary.com",
        "font-src 'self' data:",
        "worker-src 'self' blob:",
        `connect-src ${connectSrc}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'"
    ].join('; ');
};

const cspMiddleware = (req, res, next) => {
    res.setHeader('Content-Security-Policy', buildCsp(buildWsOriginFromRequest(req)));
    next();
};

module.exports = { corsHeaders, securityHeaders, cspMiddleware, buildCsp };
