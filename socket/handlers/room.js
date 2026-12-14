const { logError } = require('../../utils/logError');
const crypto = require('crypto');
const Room = require('../../models/Room');
const User = require('../../models/User');
const Message = require('../../models/Message');
const Pin = require('../../models/Pin');
const { st, detectLang } = require('../../constants/translations');
const { getIO } = require('../io');
const { PERMS, normalizeRights, getRole, getRights, hasRight, isBanned, pruneBanned } = require('../../utils/roomRights');

const SLOW_MODE_VALUES = [0, 5, 10, 30, 60, 300, 1800, 21600];
const PUBLIC_LINK_RE = /^[a-z0-9_-]{3,32}$/;

const norm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const parsePrivacy = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return {}; }
};
const canBeAddedToRoom = (targetPrivacyRaw, target, actor) => {
    if (!target || !actor || norm(target) === norm(actor)) return true;
    const p = (global.privacyMap && global.privacyMap.get(norm(target))) || parsePrivacy(targetPrivacyRaw);
    if (p.group_invites === 'none') return false;
    if (p.group_invites === 'selected') {
        return !!((p.exceptions && p.exceptions.group_invites) || []).map(norm).includes(norm(actor));
    }
    return true;
};
const genInviteLink = () => crypto.randomBytes(18).toString('base64url');
const err = (socket, key) => socket.emit('error_message', { text: st(key, detectLang(socket)) });
const notifyRoomMembers = (room, except) => {
    const io = getIO();
    (room.members || []).forEach(m => { if (m !== except) io.to(m).emit('update_chat_list'); });
};
const emitRoomUpdated = (room) => {
    const io = getIO();
    (room.members || []).forEach(m => io.to(m).emit('room_updated', { roomId: room.roomId }));
};

const handleCreateRoom = async (socket, data) => {
    try {
        const { name, type, isPublic, publicLink, description, avatar, initialMembers } = data || {};
        const cleanName = typeof name === 'string' ? name.trim() : '';
        if (!cleanName || cleanName.length > 128) {
            return err(socket, 'Название: от 1 до 128 символов');
        }
        if (description && (typeof description !== 'string' || description.length > 500)) {
            return err(socket, 'Описание не более 500 символов');
        }
        let cleanLink = null;
        if (isPublic && publicLink) {
            cleanLink = norm(publicLink);
            if (!PUBLIC_LINK_RE.test(cleanLink)) {
                return err(socket, 'Некорректная публичная ссылка');
            }
            const exists = await Room.findOne({ publicLink: cleanLink }).lean();
            if (exists) return err(socket, 'Ссылка уже занята');
        }
        const me = socket.username;
        const members = [me];
        let skippedByPrivacy = 0;
        if (Array.isArray(initialMembers) && initialMembers.length) {
            const wanted = [...new Set(initialMembers.map(norm).filter(u => /^[a-z0-9_]{3,30}$/.test(u) && u !== norm(me)))].slice(0, 100);
            if (wanted.length) {
                const found = await User.find({ username: { $in: wanted } }).select('username privacy').lean();
                found.forEach(u => {
                    if (canBeAddedToRoom(u.privacy, u.username, me)) {
                        if (!members.includes(u.username)) members.push(u.username);
                    } else skippedByPrivacy++;
                });
            }
        }
        const roomId = 'room_' + Date.now() + Math.random().toString(36).substr(2, 5);
        await Room.create({
            roomId,
            name: cleanName,
            type: type === 'channel' ? 'channel' : 'group',
            isPublic: !!isPublic,
            publicLink: isPublic ? cleanLink : null,
            inviteLink: genInviteLink(),
            description: description ? description.trim() : '',
            avatar: avatar || null,
            owner: me,
            members,
            admins: [],
            banned: []
        });
        const io = getIO();
        members.forEach(m => io.to(m).emit('update_chat_list'));
        if (skippedByPrivacy > 0) err(socket, 'Некоторые пользователи запретили добавлять их в группы и каналы');
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleUpdateRoom = async (socket, data) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId }).lean();
        if (!room) return;
        const me = socket.username;
        if (!hasRight(room, me, 'canChangeInfo')) return err(socket, 'Недостаточно прав');
        const $set = {};
        if (typeof data.name === 'string') {
            const cleanName = data.name.trim();
            if (!cleanName || cleanName.length > 128) return err(socket, 'Название: от 1 до 128 символов');
            $set.name = cleanName;
        }
        if (typeof data.description === 'string') {
            if (data.description.length > 500) return err(socket, 'Описание не более 500 символов');
            $set.description = data.description.trim();
        }
        const nextPublic = typeof data.isPublic === 'boolean' ? data.isPublic : room.isPublic;
        if (typeof data.isPublic === 'boolean') $set.isPublic = data.isPublic;
        if (typeof data.publicLink === 'string' && data.publicLink.trim()) {
            const link = norm(data.publicLink);
            if (nextPublic) {
                if (!PUBLIC_LINK_RE.test(link)) return err(socket, 'Некорректная публичная ссылка');
                const exists = await Room.findOne({ publicLink: link, roomId: { $ne: room.roomId } }).lean();
                if (exists) return err(socket, 'Ссылка уже занята');
                $set.publicLink = link;
            }
        }
        if (!nextPublic) $set.publicLink = null;
        if (typeof data.avatar === 'string' && data.avatar) $set.avatar = data.avatar;
        if (typeof data.slowModeSec === 'number') {
            if (!SLOW_MODE_VALUES.includes(data.slowModeSec)) return err(socket, 'Некорректное значение медленного режима');
            $set.slowModeSec = data.slowModeSec;
        }
        if (data.discussionGroupId !== undefined) {
            if (data.discussionGroupId === null) {
                $set.discussionGroupId = null;
            } else {
                const target = await Room.findOne({ roomId: String(data.discussionGroupId), type: 'group' }).lean();
                if (!target) return err(socket, 'Комната недоступна.');
                if (!hasRight(target, me, 'canChangeInfo')) return err(socket, 'Недостаточно прав');
                $set.discussionGroupId = target.roomId;
            }
        }
        await Room.updateOne({ roomId: data.roomId }, { $set });
        emitRoomUpdated(room);
        socket.emit('room_updated', room.roomId);
    } catch (e) { logError('socket/handlers/room', e); }
};

const joinRoomFlow = async (socket, room, viaInvite) => {
    const me = socket.username;
    const io = getIO();
    if ((room.members || []).includes(me)) {
        socket.emit('room_joined', viaInvite ? room.roomId : room.roomId);
        return;
    }
    if (isBanned(room, me)) {
        err(socket, 'Вы заблокированы в этой комнате');
        return;
    }
    await Room.updateOne({ _id: room._id }, { $push: { members: me }, $pull: { joinRequests: me } });
    io.to(me).emit('update_chat_list');
    socket.emit('room_joined', room.roomId);
    (room.members || []).forEach(m => {
        if (m !== me) io.to(m).emit('member_added', { roomId: room.roomId, user: me });
    });
};

const handleJoinPublicRoom = async (socket, id) => {
    try {
        const room = await Room.findOne({ $or: [{ roomId: id }, { publicLink: norm(id) }], isPublic: true }).lean();
        if (!room) return;
        await joinRoomFlow(socket, room, false);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleJoinByInvite = async (socket, id) => {
    try {
        const token = typeof id === 'string' ? id.trim() : '';
        if (!token) return;
        const room = await Room.findOne({ inviteLink: token }).lean();
        if (!room) return err(socket, 'Недействительная ссылка-приглашение');
        await joinRoomFlow(socket, room, true);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleRequestJoinRoom = async (socket, id) => {
    try {
        const room = await Room.findOne({ $or: [{ roomId: id }, { publicLink: norm(id) }], isPublic: false }).lean();
        if (!room || room.members.includes(socket.username) || (room.joinRequests || []).includes(socket.username)) return;
        if (isBanned(room, socket.username)) return err(socket, 'Вы заблокированы в этой комнате');
        await Room.updateOne({ _id: room._id }, { $push: { joinRequests: socket.username } });
        const io = getIO();
        const notify = new Set([room.owner, ...((room.admins || []).map(a => a.username))]);
        notify.forEach(u => io.to(u).emit('join_requested', { roomId: room.roomId, user: socket.username }));
        socket.emit('join_requested', room.roomId);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleJoinRequest = async (socket, { roomId, user, approve }) => {
    try {
        const room = await Room.findOne({ roomId }).lean();
        if (!room || !hasRight(room, socket.username, 'canInvite')) return;
        const targetUser = norm(user);
        if (!(room.joinRequests || []).includes(targetUser)) return;
        await Room.updateOne({ roomId }, { $pull: { joinRequests: targetUser } });
        if (approve && !isBanned(room, targetUser) && !room.members.includes(targetUser)) {
            await Room.updateOne({ roomId }, { $push: { members: targetUser } });
            const io = getIO();
            io.to(targetUser).emit('update_chat_list');
            io.to(targetUser).emit('room_joined', roomId);
            room.members.forEach(m => { if (m !== targetUser) io.to(m).emit('member_added', { roomId, user: targetUser }); });
        }
        socket.emit('request_handled', { roomId, user: targetUser });
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleAddMember = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId }).lean();
        if (!room) return;
        const me = socket.username;
        const role = getRole(room, me);
        const canAdd = hasRight(room, me, 'canInvite') || (room.type === 'group' && role === 'member');
        if (!canAdd) return err(socket, 'Недостаточно прав');
        const targetUser = norm(data.user);
        if (!targetUser || targetUser === norm(me)) return;
        if (isBanned(room, targetUser)) return err(socket, 'Этот пользователь заблокирован в этой комнате');
        if (room.members.includes(targetUser)) return err(socket, 'Уже участник');
        const exists = await User.findOne({ username: targetUser }).select('username privacy').lean();
        if (!exists) return err(socket, 'Пользователь не найден');
        if (!canBeAddedToRoom(exists.privacy, targetUser, me)) return err(socket, 'Этот пользователь запретил добавлять его в группы и каналы');
        await Room.updateOne({ _id: room._id }, { $push: { members: targetUser }, $pull: { joinRequests: targetUser } });
        const io = getIO();
        io.to(targetUser).emit('update_chat_list');
        io.to(targetUser).emit('room_joined', room.roomId);
        room.members.forEach(m => { if (m !== targetUser) io.to(m).emit('member_added', { roomId: room.roomId, user: targetUser }); });
        socket.emit('member_added', { roomId: room.roomId, user: targetUser });
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleSetAdmin = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room) return;
        const me = socket.username;
        if (!hasRight(room, me, 'canAddAdmins')) return err(socket, 'Недостаточно прав');
        const targetUser = norm(data.user);
        if (!targetUser || targetUser === norm(room.owner)) return;
        if (!room.members.includes(targetUser)) return err(socket, 'Пользователь не найден');
        if (data.rights === null) {
            room.admins = (room.admins || []).filter(a => norm(a.username) !== targetUser);
        } else {
            const rights = normalizeRights(data.rights || {});
            const existing = (room.admins || []).find(a => norm(a.username) === targetUser);
            if (existing) existing.rights = rights;
            else room.admins.push({ username: targetUser, rights, addedBy: me });
        }
        await room.save();
        emitRoomUpdated(room);
        socket.emit('room_updated', room.roomId);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleBanMember = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room) return;
        const me = socket.username;
        if (!hasRight(room, me, 'canBlock')) return err(socket, 'Недостаточно прав');
        const targetUser = norm(data.user);
        if (!targetUser || targetUser === norm(room.owner) || targetUser === norm(me)) return;
        const actorRole = getRole(room, me);
        const targetRole = getRole(room, targetUser);
        if (targetRole === 'owner') return;
        if (actorRole !== 'owner' && targetRole === 'admin') return err(socket, 'Недостаточно прав');
        const seconds = Number(data.seconds) > 0 ? Number(data.seconds) : 0;
        room.members = (room.members || []).filter(m => norm(m) !== targetUser);
        room.admins = (room.admins || []).filter(a => norm(a.username) !== targetUser);
        room.joinRequests = (room.joinRequests || []).filter(u => norm(u) !== targetUser);
        room.banned = (room.banned || []).filter(b => norm(b.username) !== targetUser);
        room.banned.push({ username: targetUser, until: seconds > 0 ? new Date(Date.now() + seconds * 1000) : null, by: me });
        await room.save();
        const io = getIO();
        io.to(targetUser).emit('update_chat_list');
        io.to(targetUser).emit('member_removed', { roomId: room.roomId, user: targetUser, banned: true });
        emitRoomUpdated(room);
        socket.emit('member_removed', { roomId: room.roomId, user: targetUser });
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleUnbanMember = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room) return;
        if (!hasRight(room, socket.username, 'canBlock')) return err(socket, 'Недостаточно прав');
        const targetUser = norm(data.user);
        room.banned = (room.banned || []).filter(b => norm(b.username) !== targetUser);
        await room.save();
        emitRoomUpdated(room);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleTransferOwnership = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room || norm(room.owner) !== norm(socket.username)) return;
        const me = socket.username;
        const targetUser = norm(data.user);
        if (!targetUser || targetUser === norm(me) || !room.members.includes(targetUser)) return err(socket, 'Пользователь не найден');
        const prevOwner = me;
        room.admins = (room.admins || []).filter(a => norm(a.username) !== targetUser);
        room.owner = targetUser;
        const prevEntry = (room.admins || []).find(a => norm(a.username) === norm(prevOwner));
        const fullRights = {};
        for (const perm of PERMS) fullRights[perm] = true;
        if (prevEntry) prevEntry.rights = fullRights;
        else room.admins.push({ username: prevOwner, rights: fullRights, addedBy: prevOwner });
        await room.save();
        emitRoomUpdated(room);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleRegenerateInvite = async (socket, data = {}) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room) return;
        if (!hasRight(room, socket.username, 'canChangeInfo')) return err(socket, 'Недостаточно прав');
        room.inviteLink = genInviteLink();
        await room.save();
        socket.emit('invite_link_updated', { roomId: room.roomId, inviteLink: room.inviteLink });
        emitRoomUpdated(room);
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleLeaveRoom = async (socket, roomId) => {
    try {
        const room = await Room.findOne({ roomId }).lean();
        if (!room) return;
        const io = getIO();
        const me = socket.username;
        if (norm(room.owner) === norm(me)) {
            if ((room.members || []).length > 1) {
                return err(socket, 'Сначала передайте владение новому владельцу');
            }
            await Room.deleteOne({ roomId });
            await Message.deleteMany({ receiver: roomId });
            await Pin.deleteMany({ chat_id: roomId });
            room.members.forEach(m => io.to(m).emit('update_chat_list'));
        } else {
            await Room.updateOne({ roomId }, { $pull: { members: me, admins: { username: me } } });
            io.to(me).emit('update_chat_list');
            emitRoomUpdated(room);
        }
    } catch (e) { logError('socket/handlers/room', e); }
};

const handleRemoveMember = async (socket, data) => {
    try {
        const room = await Room.findOne({ roomId: data.roomId });
        if (!room) return;
        const me = socket.username;
        const targetUser = norm(data.user);
        if (!targetUser || targetUser === norm(room.owner) || targetUser === norm(me)) return;
        const actorRole = getRole(room, me);
        const targetRole = getRole(room, targetUser);
        const allowed = actorRole === 'owner' || (hasRight(room, me, 'canBlock') && targetRole !== 'admin');
        if (!allowed) return err(socket, 'Недостаточно прав');
        room.members = (room.members || []).filter(m => norm(m) !== targetUser);
        room.admins = (room.admins || []).filter(a => norm(a.username) !== targetUser);
        room.joinRequests = (room.joinRequests || []).filter(u => norm(u) !== targetUser);
        await room.save();
        const io = getIO();
        io.to(targetUser).emit('update_chat_list');
        io.to(targetUser).emit('member_removed', { roomId, user: targetUser });
        io.to(me).emit('member_removed', { roomId, user: targetUser });
        emitRoomUpdated(room);
    } catch (e) { logError('socket/handlers/room', e); }
};

module.exports = {
    handleCreateRoom, handleUpdateRoom, handleJoinPublicRoom, handleJoinByInvite,
    handleRequestJoinRoom, handleJoinRequest, handleLeaveRoom, handleRemoveMember,
    handleAddMember, handleSetAdmin, handleBanMember, handleUnbanMember,
    handleTransferOwnership, handleRegenerateInvite
};
