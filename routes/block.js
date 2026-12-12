const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/authenticateToken');
const BlackList = require('../models/BlackList');
const { st, detectLangReq } = require('../constants/translations');
const { invalidateBlockCache } = require('../utils/blockGuard');
const { isSystemBot } = require('../utils/systemBots');

const USERNAME_RE = /^[a-z]{4,20}$/;

router.post('/api/toggle-block', authenticateToken, async (req, res) => {
    // Кто блокирует, решает только токен. Поле me из тела игнорируем:
    // иначе можно менять блок-лист другого пользователя.
    const me = req.user.username;
    const rawTarget = req.body && req.body.target;
    const target = typeof rawTarget === 'string' ? rawTarget.trim().toLowerCase() : '';

    if (!USERNAME_RE.test(target)) {
        return res.status(400).json({ error: st("Данные не полные", detectLangReq(req)) });
    }
    if (target === me) {
        return res.status(400).json({ error: st("Нельзя заблокировать себя", detectLangReq(req)) });
    }
    if (isSystemBot(target)) {
        return res.status(400).json({ error: st("Системного бота нельзя заблокировать", detectLangReq(req)) });
    }

    try {
        const check = await BlackList.findOne({ user_id: me, blocked_id: target }).lean();
        if (check) {
            await BlackList.deleteOne({ _id: check._id });
            invalidateBlockCache();
            res.json({ status: 'unblocked' });
        } else {
            await BlackList.create({ user_id: me, blocked_id: target });
            invalidateBlockCache();
            res.json({ status: 'blocked' });
        }
    } catch {
        res.status(500).json({ error: st("Ошибка базы данных", detectLangReq(req)) });
    }
});

router.get('/api/is-blocked/:me/:target', authenticateToken, async (req, res) => {
    // Смотреть можно только свой блок-лист.
    if (String(req.params.me).toLowerCase() !== req.user.username) {
        return res.status(403).json({ error: st('Нет доступа', detectLangReq(req)) });
    }
    try {
        const check = await BlackList.findOne({
            user_id: req.user.username,
            blocked_id: String(req.params.target).toLowerCase()
        }).lean();
        res.json({ blocked: !!check });
    } catch {
        res.json({ blocked: false });
    }
});

module.exports = router;
