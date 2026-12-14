const { Server } = require('socket.io');
const { setIO } = require('./io');
const { createSocketRateLimiter, cleanupSocketRateLimit } = require('../utils/rateLimiter');
const { logError } = require('../utils/logError');
const { sanitizeMongo } = require('../middleware/sanitizeMongo');
const { socketAuthMiddleware, socketPrivacyMiddleware } = require('./middleware');
const { handleJoin, handleDisconnect } = require('./handlers/join');
const { handleToggleAction } = require('./handlers/action');
const { handleForwardMessage } = require('./handlers/forward');
const { handleSetReaction } = require('./handlers/reaction');
const { handleChatMessage } = require('./handlers/message');
const { handlePinRequest, handleUnpinRequest } = require('./handlers/pin');
const { handleMarkRead, handleMarkListened, handleClearHistory } = require('./handlers/read');
const { handleDeleteMsg, handleEditMsg } = require('./handlers/edit');
const { handleSearchUser } = require('./handlers/search');
const { handleTyping } = require('./handlers/typing');
const { handleCreateRoom, handleUpdateRoom, handleJoinPublicRoom, handleJoinByInvite, handleRequestJoinRoom, handleJoinRequest, handleLeaveRoom, handleRemoveMember, handleAddMember, handleSetAdmin, handleBanMember, handleUnbanMember, handleTransferOwnership, handleRegenerateInvite } = require('./handlers/room');
const { handleCallRequest, handleCallResponse, handleWebrtcSignal, handleCallEnd, cleanupCallForUser } = require('./handlers/call');
const { handleFileOffer, handleFileAnswer, handleFileIceCandidate, handleFileCancel, handleFileComplete } = require('./handlers/fileTransfer');
const { handleE2EEInit, handleE2EEAccept } = require('./handlers/e2ee');
const User = require('../models/User');
const { shouldUpdateLastActive } = require('../utils/lastActive');




const safe = (handler) => (payload) => {
    try {
        const result = handler(payload);
        if (result && typeof result.then === 'function') {
            result.catch((err) => logError('socket/handler', err));
        }
    } catch (err) {
        logError('socket/handler', err);
    }
};




const socketOrigins = () => {
    const raw = String(process.env.SOCKET_ORIGINS || '').trim();
    if (!raw || raw === '*') return true;
    return raw.split(',').map(v => v.trim()).filter(Boolean);
};

const initSocket = (server) => {
    const io = new Server(server, {
        cors: {
            origin: socketOrigins(),
            methods: ['GET', 'POST'],
            credentials: false
        }
    });
    setIO(io);

    io.use(socketAuthMiddleware);
    io.use(socketPrivacyMiddleware);

    io.on('connection', (socket) => {
        socket.use(createSocketRateLimiter(socket, sanitizeMongo));

        socket.use((packet, nextEvent) => {
            if (socket.username && socket.authToken && shouldUpdateLastActive(socket.username, socket.authToken)) {
                User.updateOne(
                    { username: socket.username, 'sessions.tokenHash': socket.authTokenHash },
                    { $set: { "sessions.$.lastActive": new Date(), last_seen: new Date() } }
                ).catch(() => {});
            }
            nextEvent();
        });

        socket.on('join', safe((user) => handleJoin(socket, user)));
        socket.on('toggle_pin', safe((data = {}) => handleToggleAction(socket, socket.username, data.contact, 'pin')));
        socket.on('toggle_archive', safe((data = {}) => handleToggleAction(socket, socket.username, data.contact, 'archive')));
        socket.on('toggle_mute', safe((data = {}) => handleToggleAction(socket, socket.username, data.contact, 'mute')));
        socket.on('forward_message', safe((data) => handleForwardMessage(socket, data)));
        socket.on('update_chat_list', safe(() => io.to(socket.username).emit('update_chat_list')));
        socket.on('messages_read', safe(() => io.to(socket.username).emit('update_chat_list')));
        socket.on('set_reaction', safe((data) => handleSetReaction(socket, data)));
        socket.on('clear_history', safe((data = {}) => handleClearHistory(socket, { user: data.user, contact: data.contact })));
        socket.on('chat_message', safe((data) => handleChatMessage(socket, data)));
        socket.on('pin_request', safe((data) => handlePinRequest(socket, data)));
        socket.on('unpin_request', safe((data) => handleUnpinRequest(socket, data)));
        socket.on('mark_read', safe((data) => handleMarkRead(socket, data)));
        socket.on('mark_listened', safe((data) => handleMarkListened(socket, data)));
        socket.on('delete_msg', safe((id) => handleDeleteMsg(socket, id)));
        socket.on('edit_msg', safe((data) => handleEditMsg(socket, data)));
        socket.on('search_user', safe((query) => handleSearchUser(socket, query)));
        socket.on('typing', safe((data) => handleTyping(socket, data)));
        socket.on('create_room', safe((data) => handleCreateRoom(socket, data)));
        socket.on('update_room', safe((data) => handleUpdateRoom(socket, data)));
        socket.on('join_public_room', safe((id) => handleJoinPublicRoom(socket, id)));
        socket.on('request_join_room', safe((id) => handleRequestJoinRoom(socket, id)));
        socket.on('handle_join_request', safe((data) => handleJoinRequest(socket, data)));
        socket.on('leave_room', safe((roomId) => handleLeaveRoom(socket, roomId)));
        socket.on('remove_member', safe((data) => handleRemoveMember(socket, data)));
        socket.on('join_by_invite', safe((id) => handleJoinByInvite(socket, id)));
        socket.on('add_member', safe((data) => handleAddMember(socket, data)));
        socket.on('set_admin', safe((data) => handleSetAdmin(socket, data)));
        socket.on('ban_member', safe((data) => handleBanMember(socket, data)));
        socket.on('unban_member', safe((data) => handleUnbanMember(socket, data)));
        socket.on('transfer_ownership', safe((data) => handleTransferOwnership(socket, data)));
        socket.on('regenerate_invite_link', safe((data) => handleRegenerateInvite(socket, data)));
        socket.on('call_request', safe((data) => handleCallRequest(socket, data)));
        socket.on('call_response', safe((data) => handleCallResponse(socket, data)));
        socket.on('webrtc_signal', safe((data) => handleWebrtcSignal(socket, data)));
        socket.on('call_end', safe((data) => handleCallEnd(socket, data)));

        socket.on('file_offer', safe((data) => handleFileOffer(socket, data)));
        socket.on('file_answer', safe((data) => handleFileAnswer(socket, data)));
        socket.on('file_ice_candidate', safe((data) => handleFileIceCandidate(socket, data)));
        socket.on('file_cancel', safe((data) => handleFileCancel(socket, data)));
        socket.on('file_transfer_complete', safe((data) => handleFileComplete(socket, data)));

        socket.on('e2ee_init', safe((data) => handleE2EEInit(socket, data)));
        socket.on('e2ee_accept', safe((data) => handleE2EEAccept(socket, data)));

        socket.on('disconnect', () => {
            const username = socket.username ? socket.username.toLowerCase() : null;
            try {
                
                
                if (username && !Array.from(io.sockets.sockets.values()).some(s => s !== socket && s.username === username)) {
                    cleanupSocketRateLimit(username);
                }
                if (username) {
                    cleanupCallForUser(username);
                    const { callTimeouts } = require('./handlers/call');
                    for (const [key, val] of callTimeouts) {
                        if (key.startsWith(username + '_') || key.endsWith('_' + username)) {
                            clearTimeout(val);
                            callTimeouts.delete(key);
                        }
                    }
                }
                handleDisconnect(socket);
            } catch (err) {
                logError('socket/disconnect', err);
            }
        });
    });

    return io;
};

module.exports = { initSocket };
