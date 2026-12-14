const { logError } = require('../../utils/logError');
const mongoose = require('mongoose');
const Message = require('../../models/Message');
const Dialog = require('../../models/Dialog');
const User = require('../../models/User');
const Room = require('../../models/Room');
const { hasRight } = require('../../utils/roomRights');
const { getDialogId, updateDialogLastMessage } = require('../../utils/dialog');
const { clarify, obscure } = require('../../utils/crypto');
const { extractCloudinaryId } = require('../../utils/file');
const { st, detectLang } = require('../../constants/translations');
const cloudinary = require('../../config/cloudinary');
const { getIO } = require('../io');

const handleDeleteMsg = async (socket, id) => {
    try {
        const query = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { tempId: id, sender: socket.username };
        const msg = await Message.findOne(query).lean();

        if (!msg) return;
        let canDelete = msg.sender === socket.username;
        if (!canDelete && msg.receiver && msg.receiver.startsWith('room_')) {
            const room = await Room.findOne({ roomId: msg.receiver }).select('members owner admins').lean();
            if (room && room.members.includes(socket.username) && hasRight(room, socket.username, 'canDelete')) canDelete = true;
        }
        if (!canDelete) {
            const text = clarify(msg.text || '');
            const isService = msg.isService === true || /\S+\s+(закрепил|открепил|переслал|включил\(а\)|выключил\(а\)|сделал\(а\)|открыл\(а\)|скрыл\(а\)|установил\(а\)|отключил\(а\))/.test(text);
            if (isService) {
                if (msg.receiver && msg.receiver.startsWith('room_')) {
                    const room = await Room.findOne({ roomId: msg.receiver }).select('members').lean();
                    canDelete = !!room && room.members.includes(socket.username);
                } else {
                    canDelete = msg.sender === socket.username || msg.receiver === socket.username;
                }
            }
        }
        if (!canDelete) return;

        const urlsToCheck = [];
        if (msg.fileUrl && msg.fileUrl.includes('cloudinary.com')) urlsToCheck.push(msg.fileUrl);
        if (msg.fileUrls && msg.fileUrls.length > 0) {
            msg.fileUrls.forEach(u => { if (u.includes('cloudinary.com')) urlsToCheck.push(u); });
        }

        for (const url of urlsToCheck) {
            const count = await Message.countDocuments({ $or: [{ fileUrl: url }, { fileUrls: url }] });
            const userCount = await User.countDocuments({ avatar: url });
            const roomCount = await Room.countDocuments({ avatar: url });

            if (count <= 1 && userCount === 0 && roomCount === 0) {
                const publicId = extractCloudinaryId(url);
                if (publicId) {
                    const resourceType = msg.isVideoNote || msg.isMusic || msg.isAudio || url.match(/\.(mp4|webm|mov|mp3|wav|ogg|m4a)$/i) ? 'video' : 'image';
                    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(() => {});
                }
            }
        }

        const result = await Message.deleteOne(query);
        if (result?.deletedCount > 0) {
            if (!msg.receiver.startsWith('room_')) {
                await updateDialogLastMessage(getDialogId(msg.sender, msg.receiver));
            }

            const io = getIO();
            if (msg.receiver.startsWith('room_')) {
                io.to(msg.receiver).emit('msg_deleted', msg._id.toString());
            } else {
                io.to(msg.sender).to(msg.receiver).emit('msg_deleted', msg._id.toString());
            }
        }
    } catch (e) { logError('socket/handlers/edit', e); }
};

const MAX_EDIT_LENGTH = 1000;

const handleEditMsg = async (socket, data) => {
    try {
        const id = data && data.id;
        if (!id) return;
        const query = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { tempId: id, sender: socket.username };
        const msg = await Message.findOne(query).lean();
        if (!msg) return;
        let canEdit = msg.sender === socket.username;
        if (!canEdit && msg.receiver && msg.receiver.startsWith('room_')) {
            const room = await Room.findOne({ roomId: msg.receiver }).lean();
            canEdit = !!room && room.type === 'channel' && hasRight(room, socket.username, 'canEdit');
        }
        if (!canEdit) return;

        const isEncrypted = msg.is_encrypted === true;
        const rawText = typeof data.newText === 'string' ? data.newText : '';
        const newText = rawText.trim();

        const patch = { is_edited: true };
        let wideText = newText;

        if (isEncrypted) {
            // В секретном чате текст правки тоже должен приходить зашифрованным.
            if (typeof data.encrypted_text !== 'string' || !data.encrypted_text) return;
            patch.text = data.encrypted_text.slice(0, 8192);
            patch.encrypted_text = data.encrypted_text.slice(0, 8192);
            patch.encrypted_ratchet_key = typeof data.encrypted_ratchet_key === 'string'
                ? data.encrypted_ratchet_key.slice(0, 2048) : msg.encrypted_ratchet_key;
            patch.encrypted_nonce = typeof data.encrypted_nonce === 'string'
                ? data.encrypted_nonce.slice(0, 256) : msg.encrypted_nonce;
            patch.encrypted_ratchet_index = Number.isInteger(data.encrypted_ratchet_index)
                ? data.encrypted_ratchet_index : msg.encrypted_ratchet_index;
            wideText = '';
        } else {
            // Раньше правка не проверяла длину и могла затереть сообщение пустой строкой.
            if (!newText || newText.length > MAX_EDIT_LENGTH) return;
            const currentText = clarify(msg.text);
            if (currentText.includes(st('Переслано от', detectLang(socket))) || currentText === newText) return;
            patch.text = obscure(newText);
        }

        const res = await Message.updateOne({ _id: msg._id }, { $set: patch });
        if (!res || !res.matchedCount) return;

        if (!msg.receiver.startsWith('room_')) {
            const dialogId = getDialogId(msg.sender, msg.receiver);
            const lastMsg = await Message.findOne({ dialog_id: dialogId }).sort({ timestamp: -1 }).lean();
            if (lastMsg && lastMsg._id.toString() === msg._id.toString()) {
                await Dialog.updateOne(
                    { dialog_id: dialogId },
                    { $set: { lastMessageText: patch.text } }
                );
            }
        }

        const payload = {
            id: msg._id.toString(),
            sender: msg.sender,
            receiver: msg.receiver,
            text: wideText,
            is_edited: true,
            ...(isEncrypted ? {
                is_encrypted: true,
                encrypted_text: patch.encrypted_text,
                encrypted_ratchet_key: patch.encrypted_ratchet_key,
                encrypted_nonce: patch.encrypted_nonce,
                encrypted_ratchet_index: patch.encrypted_ratchet_index
            } : {})
        };

        const io = getIO();
        if (msg.receiver.startsWith('room_')) {
            io.to(msg.receiver).emit('msg_updated', payload);
        } else {
            io.to(msg.sender).to(msg.receiver).emit('msg_updated', payload);
        }
    } catch (e) {
        logError('socket/handlers/edit', e);
        try {
            socket.emit('error_message', { text: st('Не удалось изменить сообщение.', detectLang(socket)) });
        } catch { /* сокет уже закрыт */ }
    }
};

module.exports = { handleDeleteMsg, handleEditMsg };
