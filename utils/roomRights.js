const PERMS = ['canPost', 'canEdit', 'canDelete', 'canPin', 'canInvite', 'canBlock', 'canChangeInfo', 'canAddAdmins'];

function defaultAdminRights() {
    return {
        canPost: true,
        canEdit: true,
        canDelete: true,
        canPin: true,
        canInvite: true,
        canBlock: true,
        canChangeInfo: true,
        canAddAdmins: false
    };
}

function normalizeRights(input) {
    const base = defaultAdminRights();
    if (input && typeof input === 'object') {
        for (const perm of PERMS) {
            if (typeof input[perm] === 'boolean') base[perm] = input[perm];
        }
    }
    return base;
}

function norm(username) {
    return typeof username === 'string' ? username.toLowerCase() : '';
}

function getAdminEntry(room, username) {
    if (!room || !username) return null;
    const u = norm(username);
    return (room.admins || []).find(a => norm(a.username) === u) || null;
}

function getRole(room, username) {
    if (!room || !username) return null;
    const u = norm(username);
    if (norm(room.owner) === u) return 'owner';
    if (getAdminEntry(room, u)) return 'admin';
    if ((room.members || []).some(m => norm(m) === u)) return 'member';
    return null;
}

function getRights(room, username) {
    const role = getRole(room, username);
    if (role === 'owner') {
        const all = {};
        for (const perm of PERMS) all[perm] = true;
        return all;
    }
    if (role === 'admin') return normalizeRights(getAdminEntry(room, username)?.rights);
    if (role === 'member') {
        return {
            canPost: room.type !== 'channel',
            canEdit: false,
            canDelete: false,
            canPin: false,
            canInvite: room.type !== 'channel',
            canBlock: false,
            canChangeInfo: false,
            canAddAdmins: false
        };
    }
    return null;
}

function hasRight(room, username, perm) {
    const rights = getRights(room, username);
    return !!rights && rights[perm] === true;
}

function isBanned(room, username) {
    if (!room || !username) return false;
    const u = norm(username);
    const now = Date.now();
    return (room.banned || []).some(b => norm(b.username) === u && (!b.until || new Date(b.until).getTime() > now));
}

function pruneBanned(room) {
    const now = Date.now();
    room.banned = (room.banned || []).filter(b => !b.until || new Date(b.until).getTime() > now);
    return room.banned;
}

module.exports = { PERMS, defaultAdminRights, normalizeRights, getRole, getRights, hasRight, isBanned, pruneBanned };
