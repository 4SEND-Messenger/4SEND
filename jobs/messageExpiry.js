const { logError } = require('../utils/logError');
const fs = require('fs');
const path = require('path');
const Message = require('../models/Message');
const Reaction = require('../models/Reaction');
const Room = require('../models/Room');
const { getIO } = require('../socket/io');

const notifyDeleted = async (io, msg, msgIdStr) => {
    if (!msg.receiver || !msg.receiver.startsWith('room_')) {
        io.to(msg.sender).to(msg.receiver).emit('msg_deleted', msgIdStr);
        return;
    }
    
    
    const room = await Room.findOne({ roomId: msg.receiver }).select('members').lean();
    const members = room && Array.isArray(room.members) ? room.members : [msg.sender];
    const targets = new Set([...members, msg.sender]);
    targets.forEach(name => io.to(name).emit('msg_deleted', msgIdStr));
};

const startMessageExpiryJob = () => {
    setInterval(async () => {
        try {
            const expired = await Message.find({
                expires_at: { $ne: null, $lte: new Date() }
            }).lean();

            if (expired?.length > 0) {
                const io = getIO();
                for (const msg of expired) {
                    if (msg.fileUrl) {
                        const cleanPath = msg.fileUrl.startsWith('/') ? msg.fileUrl.substring(1) : msg.fileUrl;
                        const filePath = path.join(process.cwd(), cleanPath);
                        if (fs.existsSync(filePath)) {
                            try { fs.unlinkSync(filePath); } catch (e) { logError('jobs/messageExpiry', e); }
                        }
                    }

                    const msgIdStr = msg._id.toString();
                    await Message.deleteOne({ _id: msg._id });
                    await Reaction.deleteMany({ message_id: msg._id });
                    if (io) await notifyDeleted(io, msg, msgIdStr);
                }
            }
        } catch (err) {
            if (err.name === 'MissingSchemaError') return;
            logError('jobs/messageExpiry', err);
        }
    }, 10000);
};

module.exports = { startMessageExpiryJob };
