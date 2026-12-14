export interface RoomRights {
  canPost: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPin: boolean;
  canInvite: boolean;
  canBlock: boolean;
  canChangeInfo: boolean;
  canAddAdmins: boolean;
}

export interface Room {
  roomId: string;
  name: string;
  description?: string;
  type: 'group' | 'channel';
  isPublic: boolean;
  publicLink?: string;
  inviteLink?: string;
  discussionGroupId?: string | null;
  discussionGroupName?: string | null;
  discussionOptions?: { roomId: string; name: string }[];
  slowModeSec?: number;
  owner: string;
  members: string[];
  admins?: { username: string; rights: RoomRights; addedBy?: string | null }[];
  banned?: { username: string; until?: string | null; by?: string | null }[];
  joinRequests?: string[];
  avatar?: string;
  isVerified?: boolean;
  timestamp?: Date | string;
  copyRestriction?: boolean;
  autoDeleteTimer?: number;
  forwardRestriction?: boolean;
  screenshotNotification?: boolean;
  memberDetails?: RoomMember[];
  unreadCount?: number;
  myRole?: 'owner' | 'admin' | 'member' | null;
  myRights?: RoomRights | null;
  isMember?: boolean;
  canJoinByInvite?: boolean;
}

export interface RoomMember {
  username: string;
  displayName?: string;
  avatar?: string;
  isVerified?: boolean;
  isOwner?: boolean;
  role?: 'owner' | 'admin' | 'member' | null;
  rights?: RoomRights | null;
}

export interface CreateRoomData {
  name: string;
  description?: string;
  type: 'group' | 'channel';
  isPublic: boolean;
  publicLink?: string;
  avatar?: File;
  initialMembers?: string[];
}

export interface UpdateRoomData extends Partial<CreateRoomData> {
  roomId: string;
}

export interface RoomSettings {
  copyRestriction: boolean;
  forwardRestriction: boolean;
  screenshotNotification: boolean;
  autoDeleteTimer: number;
}

export interface JoinRequest {
  roomId: string;
  user: string;
  approve: boolean;
}
