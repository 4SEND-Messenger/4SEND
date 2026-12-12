const { logError } = require('../../utils/logError');
const mongoose = require('mongoose');
const Message = require('../../models/Message');
const Room = require('../../models/Room');
const Reaction = require('../../models/Reaction');
const User = require('../../models/User');
const { getIO } = require('../io');
const { sendPushNotification } = require('../../services/push');
const { st, detectLang } = require('../../constants/translations');

const handleSetReaction = async (socket, data = {}) => {
    try {
        const { msgId, emoji } = data;
        const myId = socket.username;
        if (!myId || !msgId) return;

        const query = mongoose.Types.ObjectId.isValid(msgId) ? { _id: msgId } : { tempId: msgId };
        const msg = await Message.findOne(query).lean();
        if (!msg) return;

        const realMsgId = msg._id.toString();

        let hasAccess = false;
        if (msg.sender === myId || msg.receiver === myId) {
            hasAccess = true;
        } else if (msg.receiver.startsWith('room_')) {
            const room = await Room.findOne({ roomId: msg.receiver }).lean();
            if (room && room.members.includes(myId)) hasAccess = true;
        }
        if (!hasAccess) return;

        const safeEmoji = String(emoji).substring(0, 10);

        const existing = await Reaction.findOne({ message_id: realMsgId, user: myId }).lean();
        const removed = !!(existing && existing.emoji === safeEmoji);
        if (removed) await Reaction.deleteOne({ _id: existing._id });
        else if (existing) await Reaction.updateOne({ _id: existing._id }, { $set: { emoji: safeEmoji } });
        else await Reaction.create({ message_id: realMsgId, user: myId, emoji: safeEmoji });

        const reactions = await Reaction.aggregate([
            { $match: { message_id: new mongoose.Types.ObjectId(realMsgId) } },
            { $group: { _id: "$emoji", count: { $sum: 1 } } }
        ]);
        const formattedReactions = reactions.map(r => ({ emoji: r._id, count: r.count }));

        
        
        const io = getIO();
        if (msg.receiver.startsWith('room_')) {
            io.to(msg.receiver).emit('update_msg_reactions', { msgId: realMsgId, reactions: formattedReactions, chatId: msg.receiver, sender: msg.sender, reactor: myId });
        } else {
            io.to(msg.sender).to(msg.receiver).emit('update_msg_reactions', { msgId: realMsgId, reactions: formattedReactions, chatId: msg.receiver, sender: msg.sender, reactor: myId });
        }

        if (!removed && msg.sender !== myId) {
            try {
                const [author, reactor] = await Promise.all([
                    User.findOne({ username: msg.sender }).lean(),
                    User.findOne({ username: myId }).lean()
                ]);
                if (author?.pushToken && author.notifyReactions === true) {
                    const lang = detectLang(socket);
                    const isRoom = msg.receiver.startsWith('room_');
                    const chatId = isRoom ? msg.receiver : myId;
                    const title = author.notifyNames === false ? '4SEND' : (reactor?.displayName || myId);
                    await sendPushNotification(msg.sender, {
                        data: {
                            chatId,
                            url: '/',
                            msgId: realMsgId,
                            type: 'reaction'
                        },
                        notification: {
                            title,
                            body: `${safeEmoji} ${st('Реакция на ваше сообщение', lang)}`
                        },
                        android: {
                            notification: { channelId: '4send_channel', priority: 'high', sound: 'default', icon: '/ico.png' }
                        },
                        apns: {
                            payload: {
                                aps: { sound: 'default' }
                            }
                        },
                        webpush: {
                            notification: {
                                icon: '/ico.png',
                                badge: '/ico.png'
                            }
                        }
                    });
                }
            } catch (e) { logError('socket/handlers/reaction', e); }
        }
    } catch (e) { logError('socket/handlers/reaction', e); }
};

module.exports = { handleSetReaction };
