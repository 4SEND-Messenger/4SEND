const SYSTEM_BOT_USERNAMES = ['4send_system', '4send_help'];

function isSystemBot(username) {
    if (!username) return false;
    const u = String(username).toLowerCase().replace(/^@/, '');
    return SYSTEM_BOT_USERNAMES.includes(u);
}

module.exports = { SYSTEM_BOT_USERNAMES, isSystemBot };
