import { useEffect, useState } from 'react';
import { Lock } from '../../utils/svg';
import { e2ee } from '../../utils/e2ee';
import { getSession, toBase64 } from '../../utils/e2ee/storage';
import styles from './FingerprintModal.module.css';

interface Props {
  contactUsername: string;
  contactDisplayName?: string;
  onClose: () => void;
}

function colorClass(i: number): string {
  const colors = [styles.color0, styles.color1, styles.color2, styles.color3];
  return colors[i % colors.length]!;
}

export default function FingerprintModal({ contactUsername, contactDisplayName, onClose }: Props) {
  const [fingerprint, setFingerprint] = useState('');
  const [copied, setCopied] = useState(false);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    setFingerprint('');
    setMissing(false);
    (async () => {
      try {
        const session = await getSession(contactUsername.toLowerCase());
        if (!alive) return;
        if (!session) {
          setMissing(true);
          return;
        }
        const fp = await e2ee.getFingerprint(toBase64(session.theirIdentityKey));
        if (!alive) return;
        setFingerprint(fp);
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, [contactUsername]);

  const handleCopy = () => {
    if (!fingerprint) return;
    navigator.clipboard.writeText(fingerprint.replace(/\s/g, ''));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const groups = fingerprint.split(' ');

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.card} onClick={e => e.stopPropagation()}>
        <div className={styles.lockIcon}><Lock /></div>
        <div className={styles.title}>End-to-End Encrypted</div>
        <div className={styles.contactName}>{contactDisplayName || contactUsername}</div>

        <div className={styles.divider} />

        <div className={styles.fingerprintLabel}>Fingerprint</div>
        <div className={styles.fingerprint} onClick={handleCopy} title="Click to copy">
          {groups.map((g, i) => (
            <span key={i} className={colorClass(Math.floor(i / 2))}>{g}{i < groups.length - 1 ? '\u00A0' : ''}</span>
          ))}
        </div>
        <div className={styles.hint}>{missing ? 'Start a secret chat first' : copied ? 'Copied!' : 'Tap to copy'}</div>

        <button className={styles.closeBtn} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
