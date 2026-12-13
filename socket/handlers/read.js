const { logError } = require('../../utils/logError');
const Message = require('../../models/Message');
const Dialog = require('../../models/Dialog');
const Room = require('../../models/Room');
const { getDialogId } = require('../../utils/dialog');
const { escapeRegex } = require('../../utils/escapeRegex');
const { getIO } = require('../io');

const handleMarkRead = async (socket, data = {}) => {
    try {
        const { sender, isRoom } = data;
        if (!sender) return;
        const r = socket.username.toLowerCase();
        const s = String(sender).toLowerCase();

        const io = getIO();

        if (isRoom) {
            const room = await Room.findOne({ roomId: s }).lean();
            if (room && room.members.includes(r)) {
                await Message.updateMany(
                    { receiver: s, read_by: { $ne: r } },
                    { $addToSet: { read_by: r } }
                );
                room.members.forEach(m => {
                    
                    if (m !== r) io.to(m).emit('messages_read', { sender: s, reader: r, room: s, by: r });
                });
            }
            io.to(r).emit('update_chat_list');
        } else {
            const sRegex = new RegExp('^' + escapeRegex(s) + '$', 'i');

            await Message.updateMany(
                { sender: sRegex, receiver: r, is_read: false },
                { $set: { is_read: true }, $addToSet: { read_by: r } }
            );

            const dialogId = getDialogId(s, r);
            await Dialog.updateOne(
                { dialog_id: dialogId },
                { $set: { [`unreadCounts.${r}`]: 0 } }
            );

            io.to(s).emit('messages_read', { sender: s, reader: r, by: r });
            io.to(r).emit('update_chat_list');
        }
    } catch (e) { logError('socket/handlers/read', e); }
};

const handleMarkListened = async (socket, data = {}) => {
    try {
        const me = socket.username ? socket.username.toLowerCase() : '';
        const id = String(data.messageId || data.id || '');
        if (!me || !id) return;
        const msg = await Message.findById(id).select({ sender: 1, receiver: 1 }).lean();
        if (!msg) return;
        let targets = [];
        if (String(msg.receiver || '').startsWith('room_')) {
            const room = await Room.findOne({ roomId: msg.receiver }).select({ members: 1 }).lean();
            if (!room || !room.members.includes(me)) return;
            targets = room.members.filter(m => m !== me);
        } else {
            if (msg.sender !== me && msg.receiver !== me) return;
            targets = [msg.sender === me ? msg.receiver : msg.sender];
        }
        await Message.updateOne({ _id: id }, { $addToSet: { listened_by: me } });
        const io = getIO();
        targets.forEach(u => io.to(u).emit('message_listened', { id, by: me }));
    } catch (e) { logError('socket/handlers/read', e); }
};

const handleClearHistory = async (socket, data = {}) => {
    try {
        const { contact } = data;
        const me = socket.username;
        if (!me || !contact) return;
        await Message.deleteMany({ $or: [{ sender: me, receiver: contact }, { sender: contact, receiver: me }] });

        const dialogId = getDialogId(me, contact);
        await Dialog.deleteOne({ dialog_id: dialogId });

        const io = getIO();
        io.to(me).to(contact).emit('update_chat_list');
    } catch (e) { logError('socket/handlers/read', e); }
};

module.exports = { handleMarkRead, handleMarkListened, handleClearHistory };
