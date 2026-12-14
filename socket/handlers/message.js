const { logError } = require('../../utils/logError');
const User = require('../../models/User');
const Message = require('../../models/Message');
const Dialog = require('../../models/Dialog');
const Room = require('../../models/Room');
const { getRole, getRights } = require('../../utils/roomRights');
const { getDialogId, updateDialogLastMessage } = require('../../utils/dialog');
const { obscure } = require('../../utils/crypto');
const { st, detectLang } = require('../../constants/translations');
const { getIO } = require('../io');
const { sendPushNotification } = require('../../services/push');
const { isAllowedMediaUrl } = require('../../utils/file');
const { handleHelpBotReply } = require('./help');

const buildPushBody = (socket, txt, msg, safeFileName, safeFileUrl, safeFileUrls) => {
    let pushBody = msg.is_encrypted === true ? st('🔒 Зашифрованное сообщение', detectLang(socket)) : txt;
    if (msg.is_encrypted !== true && (safeFileUrl || safeFileUrls.length > 0)) {
        let mediaType = st("📁 Файл", detectLang(socket));
        if (msg.isVideoNote) mediaType = st("📹 Видеосообщение", detectLang(socket));
        else if (msg.isAudio) mediaType = st("🎤 Голосовое сообщение", detectLang(socket));
        else if (msg.isMusic || (safeFileUrl && safeFileUrl.toLowerCase().includes('.mp3'))) mediaType = st("🎵 Аудиозапись", detectLang(socket));
        else if (safeFileUrls.length > 1) mediaType = st("📷 Фотографии", detectLang(socket));
        else {
            const extMatch = safeFileUrl.match(/\.([^.?#]+)(?:[?#]|$)/i);
            const ext = extMatch ? extMatch[1].toLowerCase() : '';
            if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) mediaType = st("📷 Фотография", detectLang(socket));
            else if (['mp4', 'webm', 'mov'].includes(ext)) mediaType = st("📹 Видео", detectLang(socket));
        }

        if (!txt || txt === safeFileName || txt === "📹 Видеосообщение" || txt === "🎤 Голосовое сообщение" || txt === "Video message" || txt === "Voice message") {
            pushBody = mediaType;
        } else {
            pushBody = `${mediaType}: ${txt}`;
        }
    }
    return pushBody.length > 60 ? pushBody.substring(0, 60) + '...' : pushBody;
};

const getDirectUnreadTotal = async (username) => {
    const rows = await Dialog.find({ [`unreadCounts.${username}`]: { $gt: 0 } })
        .select({ [`unreadCounts.${username}`]: 1 })
        .lean();
    return rows.reduce((acc, d) => {
        const raw = d.unreadCounts instanceof Map
            ? d.unreadCounts.get(username)
            : (d.unreadCounts && d.unreadCounts[username]);
        return acc + (Number(raw) || 0);
    }, 0);
};

const handleChatMessage = async (socket, data) => {
    try {
        const s = socket.username;
        const r = data.receiver ? String(data.receiver).trim().toLowerCase() : null;
        if (!s || !r) return socket.emit('error_message', { text: st('Некорректные данные получателя.', detectLang(socket)), tempId: data.tempId || null });

        const txt = typeof data.text === 'string' ? data.text : '';
        if (txt.length > 1000) return socket.emit('error_message', { text: st("Превышен лимит символов (1000).", detectLang(socket)) });

        // Медиа только с разрешённого хоста и с ограничением размера списка.
        const safeFileUrl = isAllowedMediaUrl(data.fileUrl) ? data.fileUrl.trim() : '';
        const safeFileUrls = Array.isArray(data.fileUrls)
            ? data.fileUrls.filter(isAllowedMediaUrl).map(u => u.trim()).slice(0, 10)
            : [];
        const safeFileName = typeof data.fileName === 'string' ? data.fileName.slice(0, 255) : null;
        const safeDuration = data.isAudio === true && Number.isFinite(Number(data.duration)) && Number(data.duration) > 0 ? Math.min(Number(data.duration), 3600) : null;
        const safeWaveform = Array.isArray(data.waveform) ? data.waveform.filter(n => Number.isFinite(n)).slice(0, 200) : undefined;

        // Клиент не может подменить служебные поля: isService, callType,
        // callDuration, read_by. Раньше они уходили через ...data.
        const encFields = data.is_encrypted === true ? {
            is_encrypted: true,
            encrypted_text: typeof data.encrypted_text === 'string' ? data.encrypted_text.slice(0, 8192) : null,
            encrypted_ratchet_key: typeof data.encrypted_ratchet_key === 'string' ? data.encrypted_ratchet_key.slice(0, 2048) : null,
            encrypted_nonce: typeof data.encrypted_nonce === 'string' ? data.encrypted_nonce.slice(0, 256) : null,
            encrypted_ratchet_index: Number.isInteger(data.encrypted_ratchet_index) ? data.encrypted_ratchet_index : null
        } : {};
        const safeReplyTo = typeof data.reply_to === 'string' ? data.reply_to.slice(0, 300) : null;
        const safeTempId = typeof data.tempId === 'string' ? data.tempId.slice(0, 100) : null;

        const hiddenText = data.is_encrypted === true ? (encFields.encrypted_text || obscure(txt)) : obscure(txt);

        let chatAutoDeleteTimer = 0;
        if (r.startsWith('room_')) {
            const room = await Room.findOne({ roomId: r }).lean();
            if (room) chatAutoDeleteTimer = room.autoDeleteTimer || 0;
        } else {
            const dialogId = getDialogId(s, r);
            const dialog = await Dialog.findOne({ dialog_id: dialogId }).lean();
            if (dialog) chatAutoDeleteTimer = dialog.autoDeleteTimer || 0;
        }

        let expiryDate = null;
        const parsedExpiresAt = parseInt(data.expires_at);
        let finalExpirySeconds = 0;
        if (!isNaN(parsedExpiresAt) && parsedExpiresAt > 0) {
            finalExpirySeconds = parsedExpiresAt;
        } else if (chatAutoDeleteTimer > 0) {
            finalExpirySeconds = chatAutoDeleteTimer;
        }

        if (finalExpirySeconds > 0) {
            const maxExpiry = 365 * 24 * 60 * 60;
            const safeExpiry = Math.min(finalExpirySeconds, maxExpiry);
            expiryDate = new Date(Date.now() + safeExpiry * 1000);
        }

        const safeReplyId = data.reply_to_id?.startsWith('4S_') ? null : data.reply_to_id;

        const io = getIO();

        if (r.startsWith('room_')) {
            const room = await Room.findOne({ roomId: r }).lean();
            if (!room || !room.members.includes(s)) return socket.emit('error_message', { text: st('Комната недоступна.', detectLang(socket)), tempId: data.tempId || null });
            const roomRole = getRole(room, s);
            const roomRights = getRights(room, s);
            if (room.type === 'channel' && !roomRights?.canPost) return socket.emit('error_message', { text: st('Только администраторы могут публиковать сообщения', detectLang(socket)), tempId: data.tempId || null });
            if (room.type === 'group' && room.slowModeSec > 0 && roomRole === 'member') {
                const lastTs = room.slowModeLast && room.slowModeLast[s] ? new Date(room.slowModeLast[s]).getTime() : 0;
                const remain = Math.ceil((lastTs + room.slowModeSec * 1000 - Date.now()) / 1000);
                if (remain > 0) return socket.emit('error_message', { text: st('Подождите {n} сек.', detectLang(socket)).replace('{n}', String(remain)), tempId: data.tempId || null });
            }

            const newMsgDoc = await Message.create({
                sender: s, receiver: r, text: hiddenText, fileUrl: safeFileUrl,
                fileUrls: safeFileUrls,
                fileName: safeFileName,
                isAudio: data.isAudio === true, isMusic: data.isMusic === true, isVideoNote: data.isVideoNote === true,
                duration: safeDuration, waveform: safeWaveform,
                is_encrypted: encFields.is_encrypted === true,
                encrypted_text: encFields.encrypted_text,
                encrypted_ratchet_key: encFields.encrypted_ratchet_key,
                encrypted_nonce: encFields.encrypted_nonce,
                encrypted_ratchet_index: encFields.encrypted_ratchet_index,
                reply_to: safeReplyTo, reply_to_id: safeReplyId,
                expires_at: expiryDate, is_read: false, read_by: [s],
                tempId: safeTempId,
                timestamp: new Date()
            });

            await Room.updateOne({ roomId: r }, { $set: { timestamp: newMsgDoc.timestamp } });
            if (room.type === 'group' && room.slowModeSec > 0 && roomRole === 'member') {
                await Room.updateOne({ roomId: r }, { $set: { [`slowModeLast.${s}`]: new Date() } });
            }

            const senderUser = await User.findOne({ username: s }).lean();
            const finalData = {
                id: newMsgDoc._id.toString(), sender: s, receiver: r, text: data.is_encrypted === true ? '' : txt,
                fileUrl: newMsgDoc.fileUrl, fileUrls: newMsgDoc.fileUrls, fileName: newMsgDoc.fileName,
                isAudio: newMsgDoc.isAudio, isMusic: newMsgDoc.isMusic, isVideoNote: newMsgDoc.isVideoNote,
                duration: newMsgDoc.duration, waveform: newMsgDoc.waveform,
                ...encFields,
                tempId: safeTempId, reply_to_id: safeReplyId, timestamp: newMsgDoc.timestamp, isVerified: senderUser?.isVerified || false,
                expires_at: newMsgDoc.expires_at, senderAvatar: senderUser?.avatar || null, is_read: false, listened_by: [],
                displayName: senderUser?.displayName || s
            };

            room.members.forEach(member => {
                if (member !== s) {
                    socket.to(member).emit('new_message', finalData);
                    io.to(member).emit('update_chat_list');
                }
            });
            socket.emit('new_message', { ...finalData, isSelf: true });
            io.to(s).emit('update_chat_list');

            const pushTargets = room.members.filter(member => member && member !== s);
            if (pushTargets.length > 0) {
                try {
                    const recipients = await User.find({
                        username: { $in: pushTargets },
                        pushToken: { $ne: null }
                    }).lean();
                    if (recipients.length > 0) {
                        const pushBody = buildPushBody(socket, txt, newMsgDoc, safeFileName, safeFileUrl, safeFileUrls);
                        const senderName = senderUser?.displayName || s;
                        const lang = detectLang(socket);
                        const isChannel = room.type === 'channel';
                        const roomTitle = room.name || st('Группа', lang);
                        await Promise.all(recipients.slice(0, 100).map(async (recipient) => {
                            if (isChannel ? recipient.notifyChannels === false : recipient.notifyGroups === false) return;
                            const bodyText = recipient.notifyShowText === false ? st('Новое сообщение', lang) : pushBody;
                            const body = recipient.notifyNames === false ? bodyText : `${senderName}: ${bodyText}`;
                            let totalUnread = 1;
                            try {
                                const sum = await getDirectUnreadTotal(recipient.username);
                                if (sum > 0) totalUnread = sum;
                            } catch (e) { logError('socket/handlers/message', e); }
                            await sendPushNotification(recipient.username, {
                                data: {
                                    chatId: r,
                                    url: '/',
                                    unread: String(totalUnread)
                                },
                                notification: {
                                    title: recipient.notifyNames === false ? '4SEND' : roomTitle,
                                    body
                                },
                                android: {
                                    notification: { channelId: '4send_channel', priority: 'high', sound: 'default', icon: '/ico.png' }
                                },
                                apns: {
                                    payload: {
                                        aps: { sound: 'default', badge: totalUnread }
                                    }
                                },
                                webpush: {
                                    notification: {
                                        icon: '/ico.png',
                                        badge: '/ico.png'
                                    }
                                }
                            });
                        }));
                    }
                } catch (e) { logError('socket/handlers/message', e); }
            }

            if (expiryDate) {
                const delay = expiryDate.getTime() - Date.now();
                if (delay > 0 && delay <= 2147483647) {
                    setTimeout(async () => {
                        await Message.deleteOne({ _id: newMsgDoc._id });
                        room.members.forEach(m => io.to(m).emit('msg_deleted', newMsgDoc._id.toString()));
                    }, delay);
                }
            }
            return;
        }

        const BlackList = require('../../models/BlackList');
        const isBlocked = await BlackList.findOne({ $or: [{ user_id: r, blocked_id: s }, { user_id: s, blocked_id: r }] }).lean();
        if (isBlocked) return socket.emit('error_message', { text: st("Отправка сообщений ограничена.", detectLang(socket)) });

        let targetExists;
        if (['4send_help', '4send_system'].includes(r)) {
            targetExists = true;
        } else {
            targetExists = await User.findOne({ username: r }).lean();
        }
        if (!targetExists) return socket.emit('error_message', { text: st("Пользователь не найден.", detectLang(socket)) });

        const dialogId = getDialogId(s, r);

        const newMsgDoc = await Message.create({
            dialog_id: dialogId,
            sender: s, receiver: r, text: hiddenText, fileUrl: safeFileUrl,
            fileUrls: safeFileUrls,
            fileName: safeFileName,
            isAudio: data.isAudio === true, isMusic: data.isMusic === true, isVideoNote: data.isVideoNote === true,
            is_encrypted: encFields.is_encrypted === true,
            encrypted_text: encFields.encrypted_text,
            encrypted_ratchet_key: encFields.encrypted_ratchet_key,
            encrypted_nonce: encFields.encrypted_nonce,
            encrypted_ratchet_index: encFields.encrypted_ratchet_index,
            reply_to: safeReplyTo, reply_to_id: safeReplyId,
            expires_at: expiryDate, is_read: false, read_by: [s],
            tempId: safeTempId,
            timestamp: new Date()
        });

        await Dialog.findOneAndUpdate(
            { dialog_id: dialogId },
            {
                $set: {
                    participants: [s, r],
                    lastMessageText: data.is_encrypted === true ? '🔒' : hiddenText,
                    lastSender: s,
                    lastMessageTimestamp: newMsgDoc.timestamp,
                    lastIsAudio: newMsgDoc.isAudio,
                    lastIsMusic: newMsgDoc.isMusic,
                    lastIsVideoNote: newMsgDoc.isVideoNote,
                    lastFileUrl: newMsgDoc.fileUrls && newMsgDoc.fileUrls.length > 0 ? newMsgDoc.fileUrls[0] : newMsgDoc.fileUrl,
                    lastFileName: newMsgDoc.fileName
                },
                $unset: { lastCallType: '', lastCallDuration: '', lastCallWithVideo: '' },
                $inc: { [`unreadCounts.${r}`]: 1 }
            },
            { upsert: true, new: true }
        );

        const senderUser = await User.findOne({ username: s }).lean();
        const finalData = {
            id: newMsgDoc._id.toString(), sender: s, receiver: r, text: data.is_encrypted === true ? '' : txt,
            fileUrl: newMsgDoc.fileUrl, fileUrls: newMsgDoc.fileUrls, fileName: newMsgDoc.fileName,
            isAudio: newMsgDoc.isAudio, isMusic: newMsgDoc.isMusic, isVideoNote: newMsgDoc.isVideoNote,
            ...encFields,
            tempId: safeTempId, reply_to_id: safeReplyId, timestamp: newMsgDoc.timestamp, isVerified: senderUser?.isVerified || false,
            expires_at: newMsgDoc.expires_at, senderAvatar: senderUser?.avatar || null, is_read: false, listened_by: [],
            displayName: senderUser?.displayName || s
        };

        // socket.to() не отправляет на этот сокет, но отправляет на другие
        // устройства самого отправителя — раньше они получали сообщение только после перезагрузки.
        socket.to(r).to(s).emit('new_message', finalData);
        socket.emit('new_message', { ...finalData, isSelf: true });
        io.to(r).to(s).emit('update_chat_list');

        if (r === '4send_help') {
            const q = socket.handshake?.query || {};
            const clientInfo = {
                platform: q.platform,
                device: q.device,
                appVersion: q.appVersion,
                ua: q.ua || socket.handshake?.headers?.['user-agent']
            };
            handleHelpBotReply(s, txt, dialogId, detectLang(socket), clientInfo);
        }

        if (expiryDate) {
            const delay = expiryDate.getTime() - Date.now();
            if (delay > 0 && delay <= 2147483647) {
                setTimeout(async () => {
                    await Message.deleteOne({ _id: newMsgDoc._id });
                    await updateDialogLastMessage(dialogId);
                    io.to(r).to(s).emit('msg_deleted', newMsgDoc._id.toString());
                }, delay);
            }
        }

        const targetUser = await User.findOne({ username: r }).lean();
        if (targetUser?.pushToken && s !== r && targetUser.notifyPrivate !== false) {
            const pushBody = buildPushBody(socket, txt, newMsgDoc, safeFileName, safeFileUrl, safeFileUrls);
            const lang = detectLang(socket);

            let totalUnread = 1;
            try {
                const sum = await getDirectUnreadTotal(r);
                if (sum > 0) totalUnread = sum;
            } catch (e) { logError('socket/handlers/message', e); }

            const body = targetUser.notifyShowText === false ? st('Новое сообщение', lang) : pushBody;
            const message = {
                data: {
                    chatId: String(s),
                    url: '/',
                    unread: String(totalUnread)
                },
                notification: {
                    title: targetUser.notifyNames === false ? '4SEND' : (senderUser?.displayName || s),
                    body
                },
                android: {
                    notification: { channelId: '4send_channel', priority: 'high', sound: 'default', icon: '/ico.png' }
                },
                apns: {
                    payload: {
                        aps: { sound: 'default', badge: totalUnread }
                    }
                },
                webpush: {
                    notification: {
                        icon: '/ico.png',
                        badge: '/ico.png'
                    }
                }
            };

            await sendPushNotification(r, message);
        }
    } catch (e) {
        try { socket.emit('error_message', { text: st('Ошибка отправки сообщения.', detectLang(socket)), tempId: data.tempId || null }); } catch (e) { logError('socket/handlers/message', e); }
    }
};

module.exports = { handleChatMessage };