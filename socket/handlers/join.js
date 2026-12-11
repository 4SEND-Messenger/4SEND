const { logError } = require('../../utils/logError');
const User = require('../../models/User');
const { getIO, onlineUsers } = require('../io');
const { checkServerPrivacy } = require('../../middleware/privacyWrapper');



const sendOnlineListTo = (socket) => {
    if (!socket || !socket.username) return;
    const list = Array.from(onlineUsers)
        .filter(u => checkServerPrivacy(u, socket.username, 'status'))
        .sort();
    socket.emit('online_list', list);
};

const broadcastOnlineList = (io) => {
    if (!io) return;
    for (const [, client] of io.sockets.sockets) {
        sendOnlineListTo(client);
    }
};

const handleJoin = async (socket, clientUser) => {
    const user = socket.userTokenData?.username;
    if (!user) return;

    socket.username = user;
    socket.join(user);

    try {
        if (!socket.onlineMarked) {
            socket.onlineMarked = true;
            onlineUsers.add(user);

            const dbUser = await User.findOneAndUpdate({ username: user }, { $set: { last_seen: new Date() } }, { new: true }).lean();
            if (!dbUser) return;
            socket.emit('auth_success', { username: dbUser.username, avatar: dbUser.avatar, isVerified: dbUser.isVerified, displayName: dbUser.displayName, notificationRepeat: dbUser.notificationRepeat });
            socket.emit('update_chat_list');
            broadcastOnlineList(getIO());
            return;
        }

        
        
        const dbUser = await User.findOneAndUpdate({ username: user }, { $set: { last_seen: new Date() } }, { new: true }).lean();
        if (!dbUser) return;
        socket.emit('auth_success', { username: dbUser.username, avatar: dbUser.avatar, isVerified: dbUser.isVerified, displayName: dbUser.displayName, notificationRepeat: dbUser.notificationRepeat });
        socket.emit('update_chat_list');
        sendOnlineListTo(socket);
    } catch (e) { logError('socket/handlers/join', e); }
};

const handleDisconnect = async (socket) => {
    if (!socket.username) return;
    try {
        await User.updateOne({ username: socket.username }, { $set: { last_seen: new Date() } });
        const io = getIO();
        
        const stillOnline = Array.from(io.sockets.sockets.values())
            .some(s => s !== socket && s.username === socket.username);
        if (!stillOnline) {
            onlineUsers.delete(socket.username);
            broadcastOnlineList(io);
        }
    } catch (e) { logError('socket/handlers/join', e); }
};

module.exports = { handleJoin, handleDisconnect };
