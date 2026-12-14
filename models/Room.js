const mongoose = require('mongoose');

const AdminRightsSchema = new mongoose.Schema({
    canPost: { type: Boolean, default: true },
    canEdit: { type: Boolean, default: true },
    canDelete: { type: Boolean, default: true },
    canPin: { type: Boolean, default: true },
    canInvite: { type: Boolean, default: true },
    canBlock: { type: Boolean, default: true },
    canChangeInfo: { type: Boolean, default: true },
    canAddAdmins: { type: Boolean, default: false }
}, { _id: false });

const RoomSchema = new mongoose.Schema({
    roomId: { type: String, unique: true, index: true },
    name: { type: String, maxlength: 128 },
    description: { type: String, default: '', maxlength: 500 },
    type: { type: String, enum: ['group', 'channel'] },
    isPublic: { type: Boolean, default: false },
    publicLink: { type: String, lowercase: true, trim: true, match: /^[a-z0-9_-]{3,32}$/, index: true, sparse: true },
    inviteLink: { type: String, index: true, sparse: true },
    discussionGroupId: { type: String, default: null },
    slowModeSec: { type: Number, default: 0 },
    slowModeLast: { type: Object, default: {} },
    owner: { type: String, index: true },
    members: [{ type: String }],
    admins: [{
        username: { type: String },
        rights: { type: AdminRightsSchema, default: () => ({}) },
        addedBy: { type: String, default: null }
    }],
    banned: [{
        username: { type: String },
        until: { type: Date, default: null },
        by: { type: String, default: null }
    }],
    joinRequests: [{ type: String }],
    avatar: { type: String, default: null },
    isVerified: { type: Boolean, default: false },
    timestamp: { type: Date, default: Date.now },
    copyRestriction: { type: Boolean, default: false },
    autoDeleteTimer: { type: Number, default: 0 },
    forwardRestriction: { type: Boolean, default: false },
    screenshotNotification: { type: Boolean, default: true }
});

RoomSchema.index({ members: 1 });
RoomSchema.index({ members: 1, timestamp: -1 });

module.exports = mongoose.model('Room', RoomSchema);
