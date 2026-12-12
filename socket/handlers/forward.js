const { logError } = require('../../utils/logError');
const mongoose = require('mongoose');
const User = require('../../models/User');
const Message = require('../../models/Message');
const Dialog = require('../../models/Dialog');
const Room = require('../../models/Room');
const { getDialogId } = require('../../utils/dialog');
const { clarify, obscure } = require('../../utils/crypto');
const { checkServerPrivacy } = require('../../middleware/privacyWrapper');
const { isBlockedBetween } = require('../../utils/blockGuard');
const { st, detectLang } = require('../../constants/translations');
const { broadcastSystemAction } = require('../../services/notification');
const { getIO } = require('../io');

const USERNAME_RE = /^[a-z]{4,20}$/;

const refuse = (socket, text) => {
    try { socket.emit('error_message', { text }); } catch {  }
};

const handleForwardMessage = async (socket, data = {}) => {
    const fromUser = socket.username;
    if (!fromUser || !data || typeof data !== 'object') return;

    const { msgId } = data;
    if (!mongoose.Types.ObjectId.isValid(msgId)) return;

    const tempId = typeof data.tempId === 'string' ? data.tempId.slice(0, 100) : null;

    const toUser = typeof data.toUser === 'string' ? data.toUser.trim().toLowerCase() : '';
    const isRoomTarget = toUser.startsWith('room_');
    if (!isRoomTarget && !USERNAME_RE.test(toUser)) {
        return refuse(socket, st('Некорректный получатель пересылки.', detectLang(socket)));
    }

    try {
        const original = await Message.findById(msgId).lean();
        if (!original) return;

        
        
        if (original.is_encrypted) {
            return refuse(socket, st('Зашифрованное сообщение нельзя переслать.', detectLang(socket)));
        }

        let hasAccess = false;
        let forwardFromName = original.sender;
        const origSenderUser = await User.findOne({ username: original.sender }).lean();
        if (origSenderUser && origSenderUser.displayName) {
            forwardFromName = origSenderUser.displayName;
        }
        let sourceChatId = null;

        if (!original.receiver.startsWith('room_') && (original.sender === fromUser || original.receiver === fromUser)) {
            hasAccess = true;
            sourceChatId = original.sender === fromUser ? original.receiver : original.sender;
        } else if (original.receiver.startsWith('room_')) {
            const room = await Room.findOne({ roomId: original.receiver }).lean();
            if (room && room.members.includes(fromUser)) {
                hasAccess = true;
                forwardFromName = room.name;
                sourceChatId = original.receiver;
            }
        }
        if (!hasAccess) return;

        let isForwardRestricted = false;
        if (!original.receiver.startsWith('room_')) {
            const sourceDialog = await Dialog.findOne({ dialog_id: original.dialog_id }).lean();
            if (sourceDialog && sourceDialog.forwardRestriction) isForwardRestricted = true;
        } else {
            const sourceRoom = await Room.findOne({ roomId: original.receiver }).lean();
            if (sourceRoom && sourceRoom.forwardRestriction) isForwardRestricted = true;
        }

        
        if (isForwardRestricted) {
            return refuse(socket, st('Пересылка из этого чата запрещена.', detectLang(socket)));
        }

        if (isRoomTarget) {
            const targetRoom = await Room.findOne({ roomId: toUser }).lean();
            if (!targetRoom || !targetRoom.members.includes(fromUser)) {
                return refuse(socket, st('Комната недоступна.', detectLang(socket)));
            }
            if (targetRoom.type === 'channel' && targetRoom.owner !== fromUser) {
                return refuse(socket, st('Только создатель может писать в канал.', detectLang(socket)));
            }
        } else if (toUser !== fromUser) {
            const targetUser = await User.findOne({ username: toUser }).lean();
            if (!targetUser) return refuse(socket, st('Пользователь не найден.', detectLang(socket)));
            const blocked = await isBlockedBetween(fromUser, toUser);
            if (blocked) return refuse(socket, st('Отправка сообщений ограничена.', detectLang(socket)));
        }

        if (original.sender !== fromUser && !original.receiver.startsWith('room_')) {
            const canSeeForward = checkServerPrivacy(original.sender, toUser, 'forwards');
            if (!canSeeForward) forwardFromName = st('скрыто', detectLang(socket));
        }

        const clearText = clarify(original.text);
        const forwardText = `📂 ${st('Переслано от', detectLang(socket))} ${forwardFromName}:\n${clearText}`;
        const hiddenText = obscure(forwardText);

        const dialogId = getDialogId(fromUser, toUser);

        const newMsgDoc = await Message.create({
            dialog_id: dialogId,
            sender: fromUser, receiver: toUser, text: hiddenText,
            fileUrl: original.fileUrl, fileUrls: original.fileUrls || [],
            fileName: original.fileName,
            isAudio: original.isAudio, isMusic: original.isMusic, isVideoNote: original.isVideoNote,
            is_forwarded: true, forwarded_from: forwardFromName,
            tempId,
            is_read: false, read_by: [fromUser], timestamp: new Date()
        });

        await Dialog.findOneAndUpdate(
            { dialog_id: dialogId },
            {
                $set: {
                    participants: [fromUser, toUser],
                    lastMessageText: hiddenText,
                    lastSender: fromUser,
                    lastMessageTimestamp: newMsgDoc.timestamp,
                    lastIsAudio: newMsgDoc.isAudio,
                    lastIsMusic: newMsgDoc.isMusic,
                    lastIsVideoNote: newMsgDoc.isVideoNote,
                    lastFileUrl: newMsgDoc.fileUrls && newMsgDoc.fileUrls.length > 0 ? newMsgDoc.fileUrls[0] : newMsgDoc.fileUrl,
                    lastFileName: newMsgDoc.fileName
                },
                $inc: { [`unreadCounts.${toUser}`]: 1 }
            },
            { upsert: true, new: true }
        );

        const io = getIO();
        const newMsg = {
            id: newMsgDoc._id.toString(), sender: fromUser, receiver: toUser,
            text: forwardText, fileUrl: original.fileUrl, fileUrls: original.fileUrls || [],
            fileName: original.fileName,
            isAudio: original.isAudio, isMusic: original.isMusic, isVideoNote: original.isVideoNote,
            is_forwarded: true, forwarded_from: forwardFromName,
            tempId,
            is_read: false, read_by: [fromUser],
            timestamp: newMsgDoc.timestamp
        };

        io.to(toUser).to(fromUser).emit('new_message', newMsg);
        socket.emit('message_sent_confirm', { id: newMsg.id });
        io.to(toUser).to(fromUser).emit('update_chat_list');

        if (sourceChatId) {
            await broadcastSystemAction(fromUser, sourceChatId, st('переслал(а) сообщение', detectLang(socket)));
        }
    } catch (e) {
        logError('socket/handlers/forward', e);
        refuse(socket, st('Не удалось переслать сообщение.', detectLang(socket)));
    }
};

module.exports = { handleForwardMessage };
