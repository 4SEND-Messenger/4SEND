const User = require('../../models/User');
const Room = require('../../models/Room');
const { checkServerPrivacy } = require('../../middleware/privacyWrapper');
const { escapeRegex } = require('../../utils/escapeRegex');

const handleSearchUser = async (socket, query) => {
    try {
        const q = (query || '').toString().trim();
        if (!q) return socket.emit('search_results', { users: [], rooms: [] });
        const myName = (socket.username || "").toLowerCase();

        let users = await User.find({
            $and: [
                { username: { $regex: `^${escapeRegex(q)}$`, $options: 'i' } },
                { username: { $ne: myName } }
            ]
        }).select('username avatar isVerified displayName').limit(20).lean();

        users = users.filter(u => checkServerPrivacy(u.username, myName, 'search')).slice(0, 5);

        const roomsRaw = await Room.find({
            isPublic: true,
            $or: [
                { publicLink: { $regex: escapeRegex(q), $options: 'i' } },
                { name: { $regex: escapeRegex(q), $options: 'i' } }
            ]
        }).select('roomId name type avatar isVerified publicLink members banned').sort({ timestamp: -1 }).limit(20).lean();

        const now = Date.now();
        const rooms = roomsRaw
            .filter(r => !(r.banned || []).some(b => b.username === myName && (!b.until || new Date(b.until).getTime() > now)))
            .slice(0, 5)
            .map(r => ({
                username: r.roomId,
                displayName: r.name,
                avatar: r.avatar || undefined,
                isVerified: !!r.isVerified,
                isRoom: true,
                roomType: r.type,
                publicLink: r.publicLink || null,
                memberCount: (r.members || []).length,
                isMember: (r.members || []).includes(myName)
            }));

        socket.emit('search_results', { users, rooms });
    } catch {
        socket.emit('search_results', { users: [], rooms: [] });
    }
};

module.exports = { handleSearchUser };
