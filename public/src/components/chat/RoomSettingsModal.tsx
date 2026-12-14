import { useState, useCallback, useEffect, useRef } from 'react';
import { useI18n } from '../../hooks/useI18n';
import { getSocket } from '../../services/socket';
import { api } from '../../services/api';
import styles from './RoomSettingsModal.module.css';

interface MemberDetail {
  username: string;
  displayName?: string;
  avatar?: string;
  isVerified?: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  roomId: string;
  roomName: string;
  roomAvatar?: string;
  roomDescription?: string;
  roomType: 'group' | 'channel';
  isPublic: boolean;
  publicLink?: string;
  members: string[];
  memberDetails?: MemberDetail[];
  isAdmin: boolean;
  currentUser: string;
}

export default function RoomSettingsModal({ isOpen, onClose, roomId, roomName, roomAvatar, roomDescription, roomType, isPublic: initialPublic, publicLink: initialLink, members, memberDetails, isAdmin, currentUser }: Props) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [visible, setVisible] = useState(false);
  const [entered, setEntered] = useState(false);
  const [roomPublic, setRoomPublic] = useState(initialPublic);
  const [publicLink, setPublicLink] = useState(initialLink || '');
  const [pendingRequests, setPendingRequests] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [showTypeConfirm, setShowTypeConfirm] = useState<'private' | 'public' | null>(null);
  const [confirmEntered, setConfirmEntered] = useState(false);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descText, setDescText] = useState(roomDescription || '');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatar, setAvatar] = useState(roomAvatar || '');
  const [fullRoom, setFullRoom] = useState<any>(null);
  const [addUserText, setAddUserText] = useState('');
  const [confirmBan, setConfirmBan] = useState<string | null>(null);
  const [confirmTransfer, setConfirmTransfer] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const membersRef = useRef(members);
  membersRef.current = members;

  const memberMap = useRef<Record<string, MemberDetail>>({});
  if (memberDetails) {
    memberMap.current = {};
    memberDetails.forEach(m => { memberMap.current[m.username.toLowerCase()] = m; });
  }

  const filteredMembers = members.filter(m => m.toLowerCase().includes(search.toLowerCase()));

  useEffect(() => {
    if (isOpen) {
      setVisible(true);
      setClosing(false);
      setEntered(false);
      closingRef.current = false;
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setEntered(true));
      });
      return () => cancelAnimationFrame(raf);
    }
    return;
  }, [isOpen]);

  const handleClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    setTimeout(() => onCloseRef.current(), 400);
  }, []);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingDesc) { setEditingDesc(false); return; }
        if (showTypeConfirm) { setShowTypeConfirm(null); setConfirmEntered(false); return; }
        handleClose();
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [handleClose, editingDesc, showTypeConfirm]);

  useEffect(() => {
    if (!isOpen) return;
    setRoomPublic(initialPublic);
    setPublicLink(initialLink || '');
    setLinkError('');
    setCopied(false);
    setDescText(roomDescription || '');
    setEditingDesc(false);
    setAvatar(roomAvatar || '');
  }, [isOpen, initialPublic, initialLink, roomDescription]);

  useEffect(() => {
    if (!isOpen) return;
    api.get<any>(`/api/room/${encodeURIComponent(roomId)}`)
      .then(res => {
        if (!res) return;
        setFullRoom(res);
        if (Array.isArray(res.joinRequests)) setPendingRequests(res.joinRequests);
        if (typeof res.isPublic === 'boolean') setRoomPublic(res.isPublic);
        if (typeof res.publicLink === 'string') setPublicLink(res.publicLink);
        if (typeof res.description === 'string') setDescText(res.description);
        if (typeof res.avatar === 'string') setAvatar(res.avatar);
      })
      .catch(() => {});
  }, [isOpen, roomId]);

  const myRole = fullRoom?.myRole || null;
  const myRights = fullRoom?.myRights || null;
  const isOwnerRoom = myRole === 'owner' || isAdmin;
  const canChangeInfo = isOwnerRoom || !!myRights?.canChangeInfo;
  const canInviteUsers = isOwnerRoom || !!myRights?.canInvite;
  const canBlockUsers = isOwnerRoom || !!myRights?.canBlock;
  const canAddAdmins = isOwnerRoom || !!myRights?.canAddAdmins;
  const adminUsernames = new Set<string>((fullRoom?.admins || []).map((a: any) => String(a.username).toLowerCase()));
  const inviteLinkValue = fullRoom?.inviteLink || roomId;
  const slowModeSec = Number(fullRoom?.slowModeSec || 0);
  const hideChannelMembers = roomType === 'channel' && myRole === 'member';
  const displayedMemberCount = Number(fullRoom?.memberCount ?? members.length);

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    const socket = getSocket();
    const onRequestHandled = (data: { roomId: string; user: string }) => {
      if (data.roomId === roomId) {
        setPendingRequests(prev => prev.filter(u => u !== data.user));
      }
    };
    socket.on('request_handled', onRequestHandled);
    return () => { socket.off('request_handled', onRequestHandled); };
  }, [isOpen, isAdmin, roomId]);

  const handleTogglePublic = useCallback(() => {
    if (!canChangeInfo) return;
    if (roomPublic) {
      setShowTypeConfirm('private');
      setConfirmEntered(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setConfirmEntered(true)));
    } else {
      let link = publicLink.trim();
      if (!link) {
        link = roomName.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
        if (link.length < 3) link = `room-${roomId.slice(-8)}`;
      }
      setPublicLink(link);
      setShowTypeConfirm('public');
      setConfirmEntered(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setConfirmEntered(true)));
    }
  }, [canChangeInfo, roomPublic, publicLink, roomName, roomId]);

  const confirmTypeChange = useCallback(() => {
    if (!showTypeConfirm || !canChangeInfo) return;
    const newVal = showTypeConfirm === 'public';
    setRoomPublic(newVal);
    setConfirmEntered(false);
    setTimeout(() => setShowTypeConfirm(null), 200);
    const socket = getSocket();
    socket.emit('update_room', {
      roomId,
      isPublic: newVal,
      publicLink: newVal ? publicLink : null
    });
  }, [showTypeConfirm, canChangeInfo, roomId, publicLink]);

  const cancelTypeChange = useCallback(() => {
    setConfirmEntered(false);
    setTimeout(() => setShowTypeConfirm(null), 200);
  }, []);

  const handleSaveLink = useCallback(() => {
    if (!canChangeInfo || !roomPublic) return;
    const cleaned = publicLink.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (cleaned.length < 3 || cleaned.length > 30) {
      setLinkError(t('От 3 до 30 символов: латиница, цифры, дефис'));
      return;
    }
    setLinkError('');
    setPublicLink(cleaned);
    const socket = getSocket();
    socket.emit('update_room', { roomId, publicLink: cleaned, isPublic: true });
  }, [canChangeInfo, roomPublic, publicLink, roomId, t]);

  const handleCopy = useCallback(() => {
    const link = `${window.location.origin}/?join=${roomPublic ? (publicLink || roomId) : inviteLinkValue}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  }, [publicLink, roomId, roomPublic, inviteLinkValue]);

  const handleApprove = useCallback((user: string) => {
    if (!canInviteUsers) return;
    const socket = getSocket();
    socket.emit('handle_join_request', { roomId, user, approve: true });
    setPendingRequests(prev => prev.filter(u => u !== user));
  }, [canInviteUsers, roomId]);

  const handleDeny = useCallback((user: string) => {
    if (!canInviteUsers) return;
    const socket = getSocket();
    socket.emit('handle_join_request', { roomId, user, approve: false });
    setPendingRequests(prev => prev.filter(u => u !== user));
  }, [canInviteUsers, roomId]);

  const handleAddMember = useCallback(() => {
    const user = addUserText.trim().replace(/^@/, '').toLowerCase();
    if (!user) return;
    getSocket().emit('add_member', { roomId, user });
    setAddUserText('');
  }, [addUserText, roomId]);

  const confirmBanMember = useCallback(() => {
    if (!confirmBan) return;
    getSocket().emit('ban_member', { roomId, user: confirmBan, seconds: 0 });
    setConfirmBan(null);
  }, [confirmBan, roomId]);

  const confirmTransferOwnership = useCallback(() => {
    if (!confirmTransfer) return;
    getSocket().emit('transfer_ownership', { roomId, user: confirmTransfer });
    setConfirmTransfer(null);
  }, [confirmTransfer, roomId]);

  const handleToggleAdmin = useCallback((member: string) => {
    const isAdminUser = adminUsernames.has(member.toLowerCase());
    getSocket().emit('set_admin', {
      roomId,
      user: member,
      rights: isAdminUser ? null : { canPost: true, canEdit: true, canDelete: true, canPin: true, canInvite: true, canBlock: true, canChangeInfo: true, canAddAdmins: false },
    });
  }, [roomId, adminUsernames]);

  const handleAvatarChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const up = await api.upload('/upload', fd) as { url?: string };
      if (up.url) {
        const res = await api.post<{ success?: boolean; avatar?: string }>(`/api/rooms/${encodeURIComponent(roomId)}/avatar`, { avatar: up.url });
        if (res.avatar) setAvatar(res.avatar);
      }
    } catch {}
    setAvatarUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [roomId]);

  const handleRemove = useCallback((member: string) => {
    setConfirmRemove(member);
  }, []);

  const confirmRemoveMember = useCallback(() => {
    if (!confirmRemove) return;
    const socket = getSocket();
    socket.emit('remove_member', { roomId, user: confirmRemove });
    setConfirmRemove(null);
  }, [confirmRemove, roomId]);

  const handleSaveAll = useCallback(() => {
    if (!canChangeInfo) return;
    let socket = getSocket();
    const trimmed = descText.trim();
    setEditingDesc(false);
    socket.emit('update_room', { roomId, description: trimmed });
    if (roomPublic) {
      const cleaned = publicLink.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (cleaned.length >= 3 && cleaned.length <= 30) {
        socket.emit('update_room', { roomId, publicLink: cleaned, isPublic: true });
      }
    }
  }, [canChangeInfo, descText, roomId, roomPublic, publicLink]);

  useEffect(() => {
    if (!isOpen) return;
    const socket = getSocket();
    const onRoomUpdated = async () => {
      try {
        const data = await api.get<any>(`/api/room/${encodeURIComponent(roomId)}`);
        setFullRoom(data);
        if (typeof data.isPublic === 'boolean') setRoomPublic(data.isPublic);
        if (typeof data.publicLink === 'string') setPublicLink(data.publicLink);
        if (typeof data.description === 'string') setDescText(data.description);
        if (typeof data.avatar === 'string') setAvatar(data.avatar);
      } catch {}
    };
    socket.on('room_updated', onRoomUpdated);
    socket.on('invite_link_updated', onRoomUpdated);
    socket.on('join_requested', onRoomUpdated);
    return () => { socket.off('room_updated', onRoomUpdated); socket.off('invite_link_updated', onRoomUpdated); socket.off('join_requested', onRoomUpdated); };
  }, [isOpen, roomId]);

  if (!visible) return null;

  const typeLabel = roomType === 'channel' ? t('Канал') : t('Группа');
  const memberLabel = roomType === 'channel' ? t('подписчиков') : t('участников');
  const showOpen = entered && !closing;

  const getMemberAvatar = (username: string): string | undefined => {
    return memberMap.current[username.toLowerCase()]?.avatar;
  };

  const getMemberDisplay = (username: string): string => {
    return memberMap.current[username.toLowerCase()]?.displayName || username;
  };

  return (
    <>
      <div className={`${styles.overlay} ${showOpen ? styles.active : ''} ${closing ? styles.closing : ''}`} onClick={handleClose}>
      <div className={`${styles.modal} ${showOpen ? styles.modalOpen : ''} ${closing ? styles.modalClosing : ''}`} onClick={e => e.stopPropagation()}>
        <button className={styles.closeBtn} onClick={handleClose}>&#10005;</button>

        <div className={styles.layout}>
          <div className={styles.leftPanel}>
            <div className={styles.roomHeader}>
              <div className={styles.avatarWrap}>
                {avatarUploading ? (
                  <div className={styles.avatarPlaceholder}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" className={styles.spinner}>
                      <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/>
                    </svg>
                  </div>
                ) : avatar ? (
                  <img src={avatar} alt="" className={styles.avatarImg} />
                ) : (
                  <div className={styles.avatarPlaceholder}>
                    {(roomName || '?').charAt(0).toUpperCase()}
                  </div>
                )}
                {canChangeInfo && (
                  <>
                    <button className={styles.avatarEditBtn} onClick={() => fileInputRef.current?.click()}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
                    </button>
                    <input ref={fileInputRef} type="file" accept="image/*" className={styles.avatarInput} onChange={handleAvatarChange} />
                  </>
                )}
              </div>
              <h2 className={styles.roomName}>{roomName}</h2>
              <div className={styles.roomTypeBadge}>
                <span className={styles.roomBadgeDot} />
                {typeLabel}
                <span className={styles.memberCount}>&middot; {displayedMemberCount} {memberLabel}</span>
              </div>

              {editingDesc ? (
                <div className={styles.descEditWrap}>
                  <textarea
                    className={styles.descTextarea}
                    value={descText}
                    onChange={e => setDescText(e.target.value)}
                    onBlur={handleSaveAll}
                    onKeyDown={e => { if (e.key === 'Escape') { setEditingDesc(false); setDescText(roomDescription || ''); } if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSaveAll(); } }}
                    autoFocus
                    maxLength={500}
                    rows={3}
                    placeholder={t('Описание комнаты')}
                  />
                  <div className={styles.descHint}>{t('Enter — сохранить, Esc — отмена')}</div>
                </div>
              ) : (
                <p className={styles.roomDescription} onClick={() => canChangeInfo && setEditingDesc(true)} role={canChangeInfo ? 'button' : undefined}>
                  {descText || (isAdmin ? t('Нажмите, чтобы добавить описание') : '')}
                </p>
              )}
            </div>

            {canChangeInfo && (
              <>
              <div className={styles.settingsSection}>
                <h4 className={styles.sectionTitle}>{t('Настройки')}</h4>

                <div className={styles.settingCard}>
                  <div className={styles.settingRow}>
                    <div className={styles.settingInfo}>
                      <span className={styles.settingName}>{t('Тип комнаты')}</span>
                    </div>
                    <button className={styles.typeBadge} onClick={handleTogglePublic}>
                      {roomPublic ? (
                        <><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>
                          {t('Публичный')}
                        </>
                      ) : (
                        <><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z"/></svg>
                          {t('Приватный')}
                        </>
                      )}
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style={{ opacity: 0.5 }}><path d="M7 10l5 5 5-5z"/></svg>
                    </button>
                  </div>
                  <div className={styles.settingExample}>
                    <span>{roomPublic
                      ? t('Любой может найти комнату и присоединиться по ссылке')
                      : t('Доступ только по приглашению администратора')
                    }</span>
                  </div>
                </div>

                {roomPublic && (
                  <div className={styles.settingCard}>
                    <div className={styles.settingRow}>
                      <div className={styles.settingInfo}>
                        <span className={styles.settingName}>{t('Публичная ссылка')}</span>
                        <span className={styles.settingHint}>{window.location.host}/?join={publicLink || '...'}</span>
                      </div>
                    </div>
                    <div className={styles.linkRow}>
                      <div className={styles.linkPrefix}>{window.location.host}/?join=</div>
                      <input
                        className={styles.linkInput}
                        value={publicLink}
                        onChange={e => {
                          const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
                          setPublicLink(val);
                          setLinkError('');
                        }}
                        onBlur={handleSaveLink}
                        onKeyDown={e => e.key === 'Enter' && handleSaveLink()}
                        placeholder={t('ваша-ссылка')}
                        maxLength={30}
                      />
                      <button className={styles.iconBtn} onClick={handleCopy} title={t('Копировать')}>
                        {copied ? (
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                        ) : (
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
                        )}
                      </button>
                    </div>
                    {linkError && <div className={styles.linkError}>{linkError}</div>}
                    <div className={styles.settingExample}>
                      <svg viewBox="0 0 24 24" className={styles.exampleIcon}><path d="M4 11v2h12v2h-2v2l4-4-4-4v2H4z"/></svg>
                      <span>{t('Поделитесь этой ссылкой, чтобы приглашать новых участников')}</span>
                    </div>
                  </div>
                )}

                <div className={styles.settingCard}>
                  <div className={styles.settingRow}>
                    <div className={styles.settingInfo}>
                      <span className={styles.settingName}>{t('Медленный режим')}</span>
                    </div>
                    <select value={slowModeSec} onChange={e => { const v = Number(e.target.value); setFullRoom((prev: any) => prev ? { ...prev, slowModeSec: v } : prev); getSocket().emit('update_room', { roomId, slowModeSec: v }); }} className={styles.selectInput}>
                      {[0, 5, 10, 30, 60, 300, 1800, 21600].map(s => (
                        <option key={s} value={s}>{s === 0 ? t('Выключен') : `${s} ${t('сек.')}`}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {roomType === 'channel' && (
                  <div className={styles.settingCard}>
                    <div className={styles.settingRow}>
                      <div className={styles.settingInfo}>
                        <span className={styles.settingName}>{t('Обсуждение')}</span>
                        <span className={styles.settingHint}>{t('Группа обсуждений')}</span>
                      </div>
                      <select value={fullRoom?.discussionGroupId || ''} onChange={e => { const v = e.target.value || null; setFullRoom((prev: any) => prev ? { ...prev, discussionGroupId: v } : prev); getSocket().emit('update_room', { roomId, discussionGroupId: v }); }} className={styles.selectInput}>
                        <option value="">{t('Не выбрано')}</option>
                        {(fullRoom?.discussionOptions || []).map((g: any) => (
                          <option key={g.roomId} value={g.roomId}>{g.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {!roomPublic && (
                <div className={styles.settingCard}>
                  <div className={styles.settingRow}>
                    <div className={styles.settingInfo}>
                      <span className={styles.settingName}>{t('Ссылка-приглашение')}</span>
                      <span className={styles.settingHint}>{t('Действует для всех, у кого есть ссылка')}</span>
                    </div>
                    <button className={styles.iconBtn} onClick={handleCopy} title={t('Копировать')}>
                      {copied ? (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                      ) : (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
                      )}
                    </button>
                    <button className={styles.iconBtn} onClick={() => getSocket().emit('regenerate_invite_link', { roomId })} title={t('Обновить ссылку')}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
                    </button>
                  </div>
                  <div className={styles.inviteLink}>
                    <span>{window.location.origin}/?join={inviteLinkValue}</span>
                  </div>
                </div>
                )}

                <div className={styles.settingCard}>
                  <div className={styles.settingRow}>
                    <div className={styles.settingInfo}>
                      <span className={styles.settingName}>{t('Заявки на вступление')}</span>
                      <span className={styles.settingHint}>{pendingRequests.length > 0 ? `${pendingRequests.length} ${t('ожидают')}` : t('Нет ожидающих заявок')}</span>
                    </div>
                  </div>
                  {pendingRequests.length > 0 && (
                    <div className={styles.requestsList}>
                      {pendingRequests.map(user => (
                        <div key={user} className={styles.requestItem}>
                          <div className={styles.memberAvatar}>
                            {getMemberAvatar(user) ? (
                              <img src={getMemberAvatar(user)} alt="" className={styles.memberAvatarImg} />
                            ) : (
                              user.charAt(0).toUpperCase()
                            )}
                          </div>
                          <span className={styles.memberName}>{getMemberDisplay(user)}</span>
                          <div className={styles.requestActions}>
                            <button className={styles.approveBtn} onClick={() => handleApprove(user)} title={t('Одобрить')}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                            </button>
                            <button className={styles.denyBtn} onClick={() => handleDeny(user)} title={t('Отклонить')}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>

              <div className={styles.saveSection}>
                <button className={styles.saveBtn} onClick={handleSaveAll}>
                  {t('Сохранить')}
                </button>
              </div>
              </>
            )}

          </div>

          <div className={styles.rightPanel}>
            {!hideChannelMembers && (
            <>
            <h4 className={styles.sectionTitle}>{memberLabel}</h4>

            {canInviteUsers && (
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <input className={styles.searchInput} style={{ flex: 1 }} placeholder={t('Юзернейм')} value={addUserText} onChange={e => setAddUserText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleAddMember(); }} />
                <button className={styles.addTextBtn} onClick={handleAddMember} title={t('Добавить участника')}>+</button>
              </div>
            )}

            <input
              className={styles.searchInput}
              placeholder={t('Поиск...')}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />

            <div className={styles.memberList}>
              {filteredMembers.map(member => {
                const mAvatar = getMemberAvatar(member);
                const mDisplay = getMemberDisplay(member);
                const isMe = member.toLowerCase() === currentUser.toLowerCase();
                return (
                  <div key={member} className={`${styles.memberItem} ${isMe ? styles.memberMe : ''}`}>
                    <div className={styles.memberAvatar}>
                      {mAvatar ? (
                        <img src={mAvatar} alt="" className={styles.memberAvatarImg} />
                      ) : (
                        member.charAt(0).toUpperCase()
                      )}
                    </div>
                    <span className={styles.memberName}>
                      {mDisplay}
                      {isMe && <span className={styles.youLabel}>{t('(это вы)')}</span>}
                      {!isMe && adminUsernames.has(member.toLowerCase()) && <span className={styles.youLabel}>{t('администратор')}</span>}
                    </span>
                    {!isMe && member.toLowerCase() !== (fullRoom?.owner || '').toLowerCase() && (canAddAdmins || canBlockUsers || isOwnerRoom) && (
                      <div className={styles.memberActions}>
                        {confirmRemove === member ? (
                          <div className={styles.confirmGroup}>
                            <span>{t('Удалить?')}</span>
                            <button className={styles.confirmYes} onClick={confirmRemoveMember}>{t('Да')}</button>
                            <button className={styles.confirmNo} onClick={() => setConfirmRemove(null)}>{t('Нет')}</button>
                          </div>
                        ) : confirmBan === member ? (
                          <div className={styles.confirmGroup}>
                            <span>{t('Заблокировать?')}</span>
                            <button className={styles.confirmYes} onClick={confirmBanMember}>{t('Да')}</button>
                            <button className={styles.confirmNo} onClick={() => setConfirmBan(null)}>{t('Нет')}</button>
                          </div>
                        ) : confirmTransfer === member ? (
                          <div className={styles.confirmGroup}>
                            <span>{t('Передать владение?')}</span>
                            <button className={styles.confirmYes} onClick={confirmTransferOwnership}>{t('Да')}</button>
                            <button className={styles.confirmNo} onClick={() => setConfirmTransfer(null)}>{t('Нет')}</button>
                          </div>
                        ) : (
                          <>
                            {canAddAdmins && (
                              <button className={styles.actionTextBtn} onClick={() => handleToggleAdmin(member)} title={adminUsernames.has(member.toLowerCase()) ? t('Снять администратора') : t('Сделать администратором')}>
                                {adminUsernames.has(member.toLowerCase()) ? t('Снять') : t('Админ')}
                              </button>
                            )}
                            {isOwnerRoom && (
                              <button className={styles.actionTextBtn} onClick={() => setConfirmTransfer(member)} title={t('Передать владение')}>
                                {t('Владелец')}
                              </button>
                            )}
                            {canBlockUsers && !(adminUsernames.has(member.toLowerCase()) && !isOwnerRoom) && (
                              <button className={styles.removeBtn} onClick={() => setConfirmBan(member)} title={t('Заблокировать участника')}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 12 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z" /></svg>
                              </button>
                            )}
                            {(isOwnerRoom || (canBlockUsers && !adminUsernames.has(member.toLowerCase()))) && (
                              <button className={styles.removeBtn} onClick={() => handleRemove(member)} title={t('Удалить')}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                  <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                                </svg>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!!fullRoom?.banned?.length && canBlockUsers && (
              <>
                <h4 className={styles.sectionTitle}>{t('Заблокированные')}</h4>
                <div className={styles.memberList}>
                  {fullRoom.banned.map((b: any) => (
                    <div key={b.username} className={styles.memberItem}>
                      <div className={styles.memberAvatar}>{b.username.charAt(0).toUpperCase()}</div>
                      <span className={styles.memberName}>@{b.username}</span>
                      <div className={styles.memberActions}>
                        <button className={styles.removeBtn} onClick={() => { getSocket().emit('unban_member', { roomId, user: b.username }); setFullRoom((prev: any) => prev ? { ...prev, banned: (prev.banned || []).filter((x: any) => x.username !== b.username) } : prev); }} title={t('Разблокировать')}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
            </>
            )}
          </div>
        </div>
      </div>

      {showTypeConfirm && (
        <div className={`${styles.confirmOverlay} ${confirmEntered ? styles.confirmActive : ''}`} onClick={cancelTypeChange}>
          <div className={`${styles.confirmDialog} ${confirmEntered ? styles.confirmDialogOpen : ''}`} onClick={e => e.stopPropagation()}>
            <h3>{showTypeConfirm === 'public' ? t('Сделать комнату публичной?') : t('Сделать комнату приватной?')}</h3>
            <p>{showTypeConfirm === 'public'
              ? t('Любой сможет найти комнату в поиске и присоединиться. Будет создана публичная ссылка.')
              : t('Публичная ссылка станет неактивной. Присоединиться смогут только приглашённые участники.')
            }</p>
            <div className={styles.confirmActions}>
              <button className={styles.confirmCancelBtn} onClick={cancelTypeChange}>{t('Отмена')}</button>
              <button className={styles.confirmApplyBtn} onClick={confirmTypeChange}>{t('Изменить')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
}
