const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/authenticateToken');
const User = require('../models/User');
const Room = require('../models/Room');
const Dialog = require('../models/Dialog');
const { getDialogId } = require('../utils/dialog');
const { broadcastSystemAction } = require('../services/notification');
const { st, detectLangReq } = require('../constants/translations');
const { getIO } = require('../socket/io');
const { isBlockedBetween } = require('../utils/blockGuard');

const USERNAME_RE = /^[a-z]{4,20}$/;



const canUseChat = async (me, target) => {
    if (typeof target !== 'string' || !target) return false;
    if (target.startsWith('room_')) {
        const room = await Room.findOne({ roomId: target }).lean();
        return !!room && room.members.includes(me);
    }
    if (!USERNAME_RE.test(target)) return false;
    if (target === '4send_system' || target === '4send_help') return false;
    if (await isBlockedBetween(me, target)) return false;
    const dialog = await Dialog.findOne({ dialog_id: getDialogId(me, target) }).select('_id').lean();
    return !!dialog;
};

router.post('/api/privacy', authenticateToken, async (req, res) => {
    try {
        const p = req.body;
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
            return res.status(400).json({ error: 'Invalid privacy payload' });
        }
        
        if (JSON.stringify(p).length > 4096) {
            return res.status(400).json({ error: 'Privacy settings are too large' });
        }
        await User.updateOne({ username: req.user.username }, { $set: { privacy: JSON.stringify(p) } });
        global.privacyMap.set(req.user.username.toLowerCase(), p);
        const io = getIO();
        
        
        if (io) io.to(req.user.username).emit('privacy_sync', { [req.user.username.toLowerCase()]: p });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

router.post('/api/auto-delete', authenticateToken, async (req, res) => {
    try {
        const { months } = req.body;
        if (![3, 6, 12].includes(months)) return res.status(400).json({ error: "Invalid value" });
        await User.updateOne({ username: req.user.username }, { $set: { autoDeleteMonths: months } });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

router.post('/api/auto-logout', authenticateToken, async (req, res) => {
    try {
        const { days } = req.body;
        if (![1, 7, 30, 180].includes(days)) return res.status(400).json({ error: "Invalid value" });
        await User.updateOne({ username: req.user.username }, { $set: { autoLogoutDays: days } });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

router.get('/api/security-settings', authenticateToken, async (req, res) => {
    try {
        const user = await User.findOne({ username: req.user.username }).lean();
        if (!user) return res.status(404).json({ error: 'Not found' });
        const repeat = Number(user.notificationRepeat);
        const notifyFields = ['notifyPrivate', 'notifyGroups', 'notifyChannels', 'notifyReactions', 'notifyShowText', 'notifyNames'];
        const hasNotificationSettings = notifyFields.some(field => typeof user[field] !== 'undefined');
        res.json({
            autoLogoutDays: user.autoLogoutDays || 7,
            autoDeleteMonths: user.autoDeleteMonths || 6,
            notificationRepeat: Number.isFinite(repeat) ? repeat : 5,
            notificationSettings: hasNotificationSettings ? {
                privateChats: user.notifyPrivate !== false,
                groups: user.notifyGroups !== false,
                channels: user.notifyChannels !== false,
                reactions: user.notifyReactions === true,
                showText: user.notifyShowText !== false,
                names: user.notifyNames !== false
            } : null
        });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

const NOTIFICATION_FIELDS = {
    privateChats: 'notifyPrivate',
    groups: 'notifyGroups',
    channels: 'notifyChannels',
    reactions: 'notifyReactions',
    showText: 'notifyShowText',
    names: 'notifyNames'
};

router.post('/api/notification-settings', authenticateToken, async (req, res) => {
    try {
        const body = req.body || {};
        const update = {};
        for (const [apiKey, field] of Object.entries(NOTIFICATION_FIELDS)) {
            if (typeof body[apiKey] === 'undefined') continue;
            if (typeof body[apiKey] !== 'boolean') return res.status(400).json({ error: 'Invalid' });
            update[field] = body[apiKey];
        }
        if (Object.keys(update).length > 0) {
            await User.updateOne({ username: req.user.username }, { $set: update });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

router.post('/api/notification-repeat', authenticateToken, async (req, res) => {
    try {
        const minutes = parseInt(req.body.minutes);
        if (isNaN(minutes) || minutes < 0 || minutes > 1440) return res.status(400).json({ error: 'Invalid' });
        await User.updateOne({ username: req.user.username }, { $set: { notificationRepeat: minutes } });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: "DB Error" });
    }
});

router.post('/api/toggle-chat-auto-delete', authenticateToken, async (req, res) => {
    try {
        const target = typeof req.body.target === 'string' ? req.body.target.toLowerCase() : '';
        const timer = parseInt(req.body.timer, 10);
        const me = req.user.username;
        if (!Number.isFinite(timer) || timer < 0 || timer > 365 * 24 * 60 * 60) {
            return res.status(400).json({ error: 'Invalid timer' });
        }
        if (!(await canUseChat(me, target))) return res.status(403).json({ error: 'Forbidden' });
        const actionText = timer > 0 ? st('установил(а) таймер автоудаления сообщений', detectLangReq(req)) : st('отключил(а) автоудаление сообщений', detectLangReq(req));

        if (target.startsWith('room_')) {
            const room = await Room.findOne({ roomId: target }).lean();
            if (!room || room.owner !== me) return res.status(403).json({ error: 'Not owner' });
            await Room.updateOne({ roomId: target }, { $set: { autoDeleteTimer: timer } });
        } else {
            const dialogId = getDialogId(me, target);
            await Dialog.updateOne({ dialog_id: dialogId }, { $set: { autoDeleteTimer: timer } });
        }

        await broadcastSystemAction(me, target, actionText);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

router.post('/api/toggle-chat-privacy', authenticateToken, async (req, res) => {
    try {
        const target = typeof req.body.target === 'string' ? req.body.target.toLowerCase() : '';
        const { type } = req.body;
        const state = req.body.state === true;
        const me = req.user.username;
        if (!['copy', 'forward', 'screenshot'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
        if (!(await canUseChat(me, target))) return res.status(403).json({ error: 'Forbidden' });
        let updateField = {};
        let actionText = '';

        if (type === 'copy') {
            updateField = { copyRestriction: state };
            actionText = state ? st('включил(а) запрет копирования', detectLangReq(req)) : st('выключил(а) запрет копирования', detectLangReq(req));
        } else if (type === 'forward') {
            updateField = { forwardRestriction: state };
            actionText = state ? st('скрыл(а) информацию о пересылке', detectLangReq(req)) : st('открыл(а) информацию о пересылке', detectLangReq(req));
        } else if (type === 'screenshot') {
            updateField = { screenshotNotification: state };
            actionText = state ? st('включил(а) уведомления о скриншотах', detectLangReq(req)) : st('выключил(а) уведомления о скриншотах', detectLangReq(req));
        }

        if (target.startsWith('room_')) {
            const room = await Room.findOne({ roomId: target }).lean();
            if (!room || room.owner !== me) return res.status(403).json({ error: 'Not owner' });
            await Room.updateOne({ roomId: target }, { $set: updateField });
        } else {
            const dialogId = getDialogId(me, target);
            await Dialog.updateOne({ dialog_id: dialogId }, { $set: updateField });
        }

        await broadcastSystemAction(me, target, actionText);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

router.post('/api/screenshot-notify', authenticateToken, async (req, res) => {
    try {
        const target = typeof req.body.target === 'string' ? req.body.target.toLowerCase() : '';
        const me = req.user.username;
        if (!(await canUseChat(me, target))) return res.status(403).json({ error: 'Forbidden' });

        let isEnabled = false;
        if (target.startsWith('room_')) {
            const room = await Room.findOne({ roomId: target }).lean();
            if (room && room.screenshotNotification !== false) isEnabled = true;
        } else {
            const dialogId = getDialogId(me, target);
            const dialog = await Dialog.findOne({ dialog_id: dialogId }).lean();
            if (dialog && dialog.screenshotNotification !== false) isEnabled = true;
        }

        if (isEnabled) {
            await broadcastSystemAction(me, target, st('сделал(а) скриншот', detectLangReq(req)));
        }
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

module.exports = router;
