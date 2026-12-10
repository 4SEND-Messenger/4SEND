const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();

const User = require('../models/User');
const OAuthApp = require('../models/OAuthApp');
const OAuthRequest = require('../models/OAuthRequest');
const OAuthCode = require('../models/OAuthCode');
const OAuthToken = require('../models/OAuthToken');
const {
    SCOPES,
    randomToken,
    randomCode,
    hashToken,
    hashCode,
    safeEqual,
    parseScopes,
    maskUsername,
    isAllowedRedirectUri,
    buildRedirect,
    baseUrl,
    parseBasic,
    verifyPkce,
    publicUser
} = require('../utils/oauth');
const { oauthLimiter, oauthCodeLimiter, oauthTokenLimiter, loginUserLimiter, loginIpLimiter } = require('../constants/limits');
const { sendOAuthCode } = require('../services/notification');
const {
    addOAuthSession,
    rotateOAuthSession,
    revokeOAuthSession,
    nukeUserAccount
} = require('../services/auth');
const { shouldUpdateLastActive } = require('../utils/lastActive');
const { getClientIp } = require('../utils/ip');
const { detectLangReq } = require('../constants/translations');

const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 20 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const AUTHORIZATION_CODE_TTL_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_RESENDS = 3;
const RESEND_INTERVAL_MS = 30 * 1000;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('venue-oauth-placeholder', 10);

const fail = (res, status, error, description) =>
    res.status(status).json({ error, error_description: description });

const noStore = (res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
};

const readString = (value, max = 512) => {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, max);
};

const validateAuthorizationRequest = async (input) => {
    const clientId = readString(input.client_id, 64);
    if (!clientId) return { error: 'invalid_request', description: 'client_id обязателен' };

    const app = await OAuthApp.findOne({ clientId, active: true }).lean();
    if (!app) return { error: 'invalid_client', description: 'Приложение не найдено' };

    const redirectUri = readString(input.redirect_uri, 2048);
    if (!redirectUri || !app.redirectUris.includes(redirectUri) || !isAllowedRedirectUri(redirectUri)) {
        return { error: 'invalid_request', description: 'redirect_uri не разрешён для этого приложения' };
    }

    const responseType = readString(input.response_type, 32) || 'code';
    if (responseType !== 'code') return { error: 'unsupported_response_type', description: 'Поддерживается только code' };

    const requestedScopes = parseScopes(readString(input.scope, 128));
    if (requestedScopes.some(scope => !SCOPES[scope])) {
        return { error: 'invalid_scope', description: 'Запрошено неизвестное разрешение' };
    }
    if (requestedScopes.some(scope => !app.scopes.includes(scope))) {
        return { error: 'invalid_scope', description: 'Разрешение не включено для этого приложения' };
    }
    const scope = requestedScopes.join(' ');

    const state = readString(input.state, 512);
    const codeChallenge = readString(input.code_challenge, 128) || null;
    const codeChallengeMethod = readString(input.code_challenge_method, 16) || null;

    if (codeChallenge) {
        if (codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
            return { error: 'invalid_request', description: 'Некорректный PKCE challenge' };
        }
    } else if (app.isPublic) {
        return { error: 'invalid_request', description: 'Для публичного клиента обязателен PKCE' };
    }

    return { app, redirectUri, scope, state, codeChallenge, codeChallengeMethod };
};

const authenticateClient = async (req, body) => {
    const basic = parseBasic(req.headers.authorization);
    const clientId = readString(basic ? basic.clientId : body.client_id, 64);
    if (!clientId) return { error: 'invalid_client', description: 'client_id обязателен' };

    const app = await OAuthApp.findOne({ clientId, active: true }).lean();
    if (!app) return { error: 'invalid_client', description: 'Приложение не найдено' };

    if (!app.isPublic) {
        const secret = basic ? basic.clientSecret : readString(body.client_secret, 256);
        if (!secret || !app.clientSecretHash || !safeEqual(hashToken(secret), app.clientSecretHash)) {
            return { error: 'invalid_client', description: 'Неверный client_secret' };
        }
    }

    return { app };
};

const createTokenPair = async (app, username, scope, ip) => {
    const accessToken = randomToken(48);
    const refreshToken = randomToken(48);
    const sessionId = randomToken(18);
    const now = Date.now();
    const accessExpiresAt = new Date(now + ACCESS_TOKEN_TTL_MS);
    const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS);
    const scopes = parseScopes(scope);
    const device = app.name;

    const added = await addOAuthSession({
        username,
        token: accessToken,
        sessionId,
        device,
        ip,
        clientId: app.clientId,
        clientName: app.name,
        scopes
    });
    if (!added) return null;

    try {
        await OAuthToken.create({
            accessTokenHash: hashToken(accessToken),
            refreshTokenHash: hashToken(refreshToken),
            sessionId,
            username,
            clientId: app.clientId,
            clientName: app.name,
            scope: scopes.join(' '),
            accessExpiresAt,
            refreshExpiresAt
        });
    } catch {
        await revokeOAuthSession(username, sessionId);
        return null;
    }

    return {
        accessToken,
        refreshToken,
        scope: scopes.join(' '),
        accessExpiresAt,
        refreshExpiresAt
    };
};

const sendTokens = (res, pair, app, user) => {
    noStore(res);
    res.json({
        access_token: pair.accessToken,
        token_type: 'Bearer',
        expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
        refresh_token: pair.refreshToken,
        scope: pair.scope,
        client: { id: app.clientId, name: app.name },
        user: publicUser(user)
    });
};

router.get('/.well-known/oauth-authorization-server', (req, res) => {
    const issuer = baseUrl(req);
    noStore(res);
    res.json({
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        userinfo_endpoint: `${issuer}/oauth/userinfo`,
        introspection_endpoint: `${issuer}/oauth/introspect`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        scopes_supported: Object.keys(SCOPES),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
        code_challenge_methods_supported: ['S256'],
        service_documentation: `${issuer}/oauth/authorize`
    });
});

router.get('/oauth/authorize/info', oauthLimiter, async (req, res) => {
    try {
        const validation = await validateAuthorizationRequest(req.query);
        if (validation.error) return fail(res, 400, validation.error, validation.description);
        const { app, redirectUri, scope, state } = validation;
        noStore(res);
        res.json({
            client: {
                id: app.clientId,
                name: app.name,
                website: app.website || null,
                public: Boolean(app.isPublic)
            },
            redirectUri,
            scopes: parseScopes(scope).map(id => ({ id, ...SCOPES[id] })),
            state,
            prefillUsername: req.session && req.session.username ? req.session.username : null,
            codeExpiresIn: Math.floor(CODE_TTL_MS / 1000)
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось подготовить вход');
    }
});

router.post('/oauth/authorize/login', loginUserLimiter, loginIpLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const validation = await validateAuthorizationRequest(body);
        if (validation.error) return fail(res, 400, validation.error, validation.description);
        const { app, redirectUri, scope, state, codeChallenge, codeChallengeMethod } = validation;

        const username = readString(body.username, 20).toLowerCase();
        const password = typeof body.password === 'string' ? body.password : '';
        if (!/^[a-z]{4,20}$/.test(username) || password.length < 8 || password.length > 30) {
            return fail(res, 400, 'invalid_credentials', 'Неверный логин или пароль');
        }

        const user = await User.findOne({ username }).lean();
        if (!user) {
            await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
            return fail(res, 400, 'invalid_credentials', 'Неверный логин или пароль');
        }

        if (user.panicPassword && await bcrypt.compare(password, user.panicPassword)) {
            await nukeUserAccount(user.username);
            return fail(res, 400, 'invalid_credentials', 'Неверный логин или пароль');
        }

        if (!(await bcrypt.compare(password, user.password))) {
            return fail(res, 400, 'invalid_credentials', 'Неверный логин или пароль');
        }

        if (user.twoFactorPassword) {
            const twoFactor = typeof body.twoFactorPassword === 'string' ? body.twoFactorPassword : '';
            if (!twoFactor) {
                noStore(res);
                return res.json({ requires2FA: true, maskedUsername: maskUsername(username) });
            }
            if (twoFactor.length > 30 || !(await bcrypt.compare(twoFactor, user.twoFactorPassword))) {
                return fail(res, 400, 'invalid_credentials', 'Неверный 2FA пароль');
            }
        }

        if (user.role === 'banned') return fail(res, 403, 'access_denied', 'Аккаунт заблокирован');

        const challenge = randomToken(32);
        const code = randomCode();
        const now = new Date();
        const device = readString(req.headers['user-agent'] || 'Unknown Device', 160);
        const lang = detectLangReq(req);

        await OAuthRequest.deleteMany({ username, clientId: app.clientId });
        await OAuthRequest.create({
            challengeHash: hashToken(challenge),
            codeHash: hashCode(code),
            clientId: app.clientId,
            redirectUri,
            scope,
            codeChallenge,
            codeChallengeMethod,
            username,
            device,
            ip: getClientIp(req),
            lang,
            state,
            lastSentAt: now,
            codeExpiresAt: new Date(now.getTime() + CODE_TTL_MS),
            expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS)
        });

        await sendOAuthCode(username, app.name, code, device, getClientIp(req), lang);

        noStore(res);
        res.json({
            challenge,
            maskedUsername: maskUsername(username),
            expiresIn: Math.floor(CODE_TTL_MS / 1000),
            resendAfter: Math.floor(RESEND_INTERVAL_MS / 1000)
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось отправить код');
    }
});

router.post('/oauth/authorize/resend', oauthCodeLimiter, async (req, res) => {
    try {
        const challenge = readString((req.body || {}).challenge, 128);
        if (!challenge) return fail(res, 400, 'invalid_request', 'Не указан запрос');

        const request = await OAuthRequest.findOne({ challengeHash: hashToken(challenge) });
        if (!request || request.expiresAt.getTime() <= Date.now() || request.codeExpiresAt.getTime() <= Date.now()) {
            return fail(res, 400, 'expired_token', 'Код истёк. Начните вход заново');
        }
        if (request.resendCount >= MAX_RESENDS) {
            return fail(res, 429, 'too_many_requests', 'Код можно отправить не более трёх раз');
        }
        const lastSent = request.lastSentAt ? request.lastSentAt.getTime() : 0;
        const waitMs = RESEND_INTERVAL_MS - (Date.now() - lastSent);
        if (waitMs > 0) {
            res.setHeader('Retry-After', Math.ceil(waitMs / 1000));
            return fail(res, 429, 'slow_down', `Повторите через ${Math.ceil(waitMs / 1000)} с`);
        }
        const app = await OAuthApp.findOne({ clientId: request.clientId, active: true }).lean();
        if (!app) return fail(res, 400, 'invalid_client', 'Приложение отключено');

        const code = randomCode();
        const now = new Date();
        request.codeHash = hashCode(code);
        request.codeExpiresAt = new Date(now.getTime() + CODE_TTL_MS);
        request.lastSentAt = now;
        request.resendCount += 1;
        await request.save();
        await sendOAuthCode(request.username, app.name, code, request.device || 'Unknown Device', request.ip || 'Unknown IP', request.lang || 'ru');

        noStore(res);
        res.json({
            expiresIn: Math.floor(CODE_TTL_MS / 1000),
            resendAfter: Math.floor(RESEND_INTERVAL_MS / 1000)
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось отправить код повторно');
    }
});

router.post('/oauth/authorize/verify', oauthCodeLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const challenge = readString(body.challenge, 128);
        const code = readString(body.code, 16);
        if (!challenge || !/^\d{6}$/.test(code)) return fail(res, 400, 'invalid_request', 'Введите шестизначный код');

        const request = await OAuthRequest.findOne({ challengeHash: hashToken(challenge) });
        if (!request || request.expiresAt.getTime() <= Date.now() || request.codeExpiresAt.getTime() <= Date.now()) {
            return fail(res, 400, 'expired_token', 'Код истёк. Начните вход заново');
        }
        if (request.attempts >= MAX_CODE_ATTEMPTS) {
            await OAuthRequest.deleteOne({ _id: request._id });
            return fail(res, 429, 'too_many_requests', 'Слишком много попыток. Начните вход заново');
        }

        if (!safeEqual(hashCode(code), request.codeHash)) {
            const attempts = request.attempts + 1;
            if (attempts >= MAX_CODE_ATTEMPTS) {
                await OAuthRequest.deleteOne({ _id: request._id });
                return fail(res, 429, 'too_many_requests', 'Слишком много попыток. Начните вход заново');
            }
            await OAuthRequest.updateOne({ _id: request._id }, { $inc: { attempts: 1 } });
            return fail(res, 400, 'invalid_code', `Неверный код. Осталось попыток: ${MAX_CODE_ATTEMPTS - attempts}`);
        }

        const app = await OAuthApp.findOne({ clientId: request.clientId, active: true }).lean();
        if (!app || !app.redirectUris.includes(request.redirectUri)) {
            await OAuthRequest.deleteOne({ _id: request._id });
            return fail(res, 400, 'invalid_client', 'Приложение или адрес возврата изменились');
        }

        const consumed = await OAuthRequest.deleteOne({ _id: request._id, codeHash: request.codeHash });
        if (consumed.deletedCount === 0) return fail(res, 400, 'invalid_request', 'Код уже использован');

        const authorizationCode = randomToken(32);
        await OAuthCode.create({
            codeHash: hashToken(authorizationCode),
            clientId: request.clientId,
            redirectUri: request.redirectUri,
            scope: request.scope,
            codeChallenge: request.codeChallenge,
            codeChallengeMethod: request.codeChallengeMethod,
            username: request.username,
            expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS)
        });

        noStore(res);
        res.json({
            redirectUrl: buildRedirect(request.redirectUri, {
                code: authorizationCode,
                state: request.state
            }),
            appName: app.name
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось подтвердить код');
    }
});

router.post('/oauth/authorize/deny', oauthLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const clientId = readString(body.client_id, 64);
        const redirectUri = readString(body.redirect_uri, 2048);
        const state = readString(body.state, 512);
        const app = await OAuthApp.findOne({ clientId, active: true }).lean();
        if (!app || !app.redirectUris.includes(redirectUri) || !isAllowedRedirectUri(redirectUri)) {
            return fail(res, 400, 'invalid_request', 'Некорректный запрос');
        }
        noStore(res);
        res.json({ redirectUrl: buildRedirect(redirectUri, { error: 'access_denied', state }) });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось отменить вход');
    }
});

router.post('/oauth/token', oauthTokenLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const auth = await authenticateClient(req, body);
        if (auth.error) return fail(res, 401, auth.error, auth.description);
        const app = auth.app;
        const grantType = readString(body.grant_type, 48);

        if (grantType === 'authorization_code') {
            const code = readString(body.code, 256);
            const redirectUri = readString(body.redirect_uri, 2048);
            const verifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
            if (!code || !redirectUri) return fail(res, 400, 'invalid_request', 'code и redirect_uri обязательны');

            const record = await OAuthCode.findOneAndUpdate(
                {
                    codeHash: hashToken(code),
                    clientId: app.clientId,
                    usedAt: null,
                    expiresAt: { $gt: new Date() }
                },
                { $set: { usedAt: new Date() } },
                { new: false }
            ).lean();
            if (!record) return fail(res, 400, 'invalid_grant', 'Код недействителен или истёк');
            if (record.redirectUri !== redirectUri) return fail(res, 400, 'invalid_grant', 'redirect_uri не совпадает');
            if (record.codeChallenge && !verifyPkce(verifier, record.codeChallenge)) {
                return fail(res, 400, 'invalid_grant', 'PKCE проверка не пройдена');
            }

            const user = await User.findOne({ username: record.username }).lean();
            if (!user || user.role === 'banned') return fail(res, 400, 'invalid_grant', 'Аккаунт недоступен');

            const pair = await createTokenPair(app, user.username, record.scope, getClientIp(req));
            if (!pair) return fail(res, 500, 'server_error', 'Не удалось создать сессию');
            sendTokens(res, pair, app, user);
            return;
        }

        if (grantType === 'refresh_token') {
            const refreshToken = readString(body.refresh_token, 256);
            if (!refreshToken) return fail(res, 400, 'invalid_request', 'refresh_token обязателен');
            const refreshHash = hashToken(refreshToken);
            const record = await OAuthToken.findOne({
                refreshTokenHash: refreshHash,
                clientId: app.clientId,
                revokedAt: null,
                refreshExpiresAt: { $gt: new Date() }
            }).lean();
            if (!record) return fail(res, 400, 'invalid_grant', 'Сессия истекла');

            const user = await User.findOne({ username: record.username }).lean();
            if (!user || user.role === 'banned') return fail(res, 400, 'invalid_grant', 'Аккаунт недоступен');
            const session = (user.sessions || []).find(item => item.sessionId === record.sessionId);
            if (!session) {
                await OAuthToken.updateOne({ _id: record._id }, { $set: { revokedAt: new Date() } });
                return fail(res, 400, 'invalid_grant', 'Сессия отозвана');
            }

            const accessToken = randomToken(48);
            const nextRefresh = randomToken(48);
            const now = Date.now();
            const rotated = await OAuthToken.findOneAndUpdate(
                {
                    _id: record._id,
                    refreshTokenHash: refreshHash,
                    revokedAt: null,
                    refreshExpiresAt: { $gt: new Date(now) }
                },
                {
                    $set: {
                        accessTokenHash: hashToken(accessToken),
                        refreshTokenHash: hashToken(nextRefresh),
                        accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
                        refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_MS),
                        lastUsedAt: new Date(now)
                    }
                },
                { new: true }
            ).lean();
            if (!rotated) return fail(res, 400, 'invalid_grant', 'Сессия истекла');

            const sessionUpdated = await rotateOAuthSession(user.username, record.sessionId, accessToken);
            if (!sessionUpdated) {
                await OAuthToken.updateOne({ _id: record._id }, { $set: { revokedAt: new Date() } });
                return fail(res, 400, 'invalid_grant', 'Сессия отозвана');
            }

            sendTokens(res, {
                accessToken,
                refreshToken: nextRefresh,
                scope: record.scope,
                accessExpiresAt: rotated.accessExpiresAt,
                refreshExpiresAt: rotated.refreshExpiresAt
            }, app, user);
            return;
        }

        return fail(res, 400, 'unsupported_grant_type', 'Поддерживаются authorization_code и refresh_token');
    } catch {
        fail(res, 500, 'server_error', 'Не удалось выдать токен');
    }
});

router.get('/oauth/userinfo', async (req, res) => {
    try {
        const header = req.headers.authorization || '';
        if (!header.startsWith('Bearer ')) {
            res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
            return fail(res, 401, 'invalid_token', 'Требуется Bearer токен');
        }
        const token = header.slice(7).trim();
        const record = await OAuthToken.findOne({
            accessTokenHash: hashToken(token),
            revokedAt: null,
            accessExpiresAt: { $gt: new Date() }
        }).lean();
        if (!record) {
            res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
            return fail(res, 401, 'invalid_token', 'Токен недействителен');
        }

        const user = await User.findOne({ username: record.username }).lean();
        const session = user ? (user.sessions || []).find(item => item.sessionId === record.sessionId) : null;
        if (!user || user.role === 'banned' || !session) {
            res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
            return fail(res, 401, 'invalid_token', 'Сессия отозвана');
        }

        if (shouldUpdateLastActive(record.username, token)) {
            await User.updateOne(
                { username: record.username, 'sessions.sessionId': record.sessionId },
                { $set: { 'sessions.$.lastActive': new Date(), last_seen: new Date() } }
            );
        }

        noStore(res);
        res.json({
            ...publicUser(user),
            scope: record.scope,
            client: { id: record.clientId, name: record.clientName },
            updated_at: user.last_seen || null
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось получить профиль');
    }
});

router.post('/oauth/introspect', oauthTokenLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const auth = await authenticateClient(req, body);
        if (auth.error) return fail(res, 401, auth.error, auth.description);
        const token = readString(body.token, 256);
        if (!token) return res.json({ active: false });

        const record = await OAuthToken.findOne({
            accessTokenHash: hashToken(token),
            clientId: auth.app.clientId,
            revokedAt: null,
            accessExpiresAt: { $gt: new Date() }
        }).lean();
        if (!record) return res.json({ active: false });

        const user = await User.findOne({ username: record.username }).lean();
        const session = user ? (user.sessions || []).find(item => item.sessionId === record.sessionId) : null;
        if (!user || user.role === 'banned' || !session) return res.json({ active: false });

        noStore(res);
        res.json({
            active: true,
            sub: record.username,
            username: record.username,
            client_id: record.clientId,
            scope: record.scope,
            token_type: 'Bearer',
            exp: Math.floor(record.accessExpiresAt.getTime() / 1000),
            iat: Math.floor(new Date(record.createdAt).getTime() / 1000)
        });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось проверить токен');
    }
});

router.post('/oauth/revoke', oauthTokenLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const auth = await authenticateClient(req, body);
        if (auth.error) return fail(res, 401, auth.error, auth.description);
        const token = readString(body.token, 256);
        if (!token) return res.json({ success: true });
        const tokenHash = hashToken(token);
        const record = await OAuthToken.findOne({
            clientId: auth.app.clientId,
            $or: [{ accessTokenHash: tokenHash }, { refreshTokenHash: tokenHash }]
        }).lean();
        if (record) {
            await OAuthToken.updateOne({ _id: record._id }, { $set: { revokedAt: new Date() } });
            await revokeOAuthSession(record.username, record.sessionId);
        }
        res.json({ success: true });
    } catch {
        fail(res, 500, 'server_error', 'Не удалось отозвать токен');
    }
});

module.exports = router;
