import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useI18n } from '../hooks/useI18n';
import AuthPattern from '../components/AuthPattern';
import styles from './OAuthAuthorizePage.module.css';

const API_BASE = import.meta.env.VITE_API_URL ?? '';
const PARAM_KEYS = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state', 'code_challenge', 'code_challenge_method'];

const TEXT = {
  ru: {
    secure: 'Безопасный вход',
    connecting: 'Проверяем приложение',
    signingIn: 'Вход через 4SEND',
    appAccess: 'запрашивает доступ к вашему аккаунту',
    willReceive: 'Приложение получит',
    privacyNote: 'Доступ к чатам, сообщениям и файлам не предоставляется.',
    username: 'Имя пользователя',
    password: 'Пароль',
    twoFactor: 'Пароль двухфакторной аутентификации',
    signIn: 'Войти',
    sending: 'Отправляем код...',
    codeTitle: 'Подтвердите вход',
    codeSent: 'Код отправлен в «Системные уведомления»',
    codeFor: 'Аккаунт',
    codeLabel: 'Шестизначный код',
    confirm: 'Подтвердить',
    checking: 'Проверяем...',
    resend: 'Отправить код ещё раз',
    resendIn: 'Повторить через {s} с',
    expires: 'Код действует ещё {s}',
    expired: 'Срок действия кода истёк',
    back: 'Войти другим аккаунтом',
    cancel: 'Отмена',
    deny: 'Отклонить',
    success: 'Готово',
    redirecting: 'Перенаправляем в приложение...',
    fatal: 'Не удалось открыть страницу входа',
    close: 'Вернуться на главную',
    retry: 'Попробовать снова',
    codeError: 'Введите шестизначный код',
    credentialsError: 'Введите имя пользователя и пароль',
    twoFactorRequired: 'Введите пароль двухфакторной аутентификации',
    expiredError: 'Код истёк. Начните вход заново.',
    footer: '4SEND не раскрывает ваш пароль и не передаёт данные сессии приложению.'
  },
  en: {
    secure: 'Secure sign-in',
    connecting: 'Checking the application',
    signingIn: 'Sign in with 4SEND',
    appAccess: 'wants access to your account',
    willReceive: 'The app will receive',
    privacyNote: 'Access to chats, messages and files is not granted.',
    username: 'Username',
    password: 'Password',
    twoFactor: 'Two-factor authentication password',
    signIn: 'Sign in',
    sending: 'Sending code...',
    codeTitle: 'Confirm sign-in',
    codeSent: 'A code was sent to System notifications',
    codeFor: 'Account',
    codeLabel: 'Six-digit code',
    confirm: 'Confirm',
    checking: 'Checking...',
    resend: 'Send the code again',
    resendIn: 'Retry in {s}s',
    expires: 'Code expires in {s}',
    expired: 'The code has expired',
    back: 'Use another account',
    cancel: 'Cancel',
    deny: 'Deny',
    success: 'Done',
    redirecting: 'Redirecting to the application...',
    fatal: 'Unable to open the sign-in page',
    close: 'Back to home',
    retry: 'Try again',
    codeError: 'Enter the six-digit code',
    credentialsError: 'Enter your username and password',
    twoFactorRequired: 'Enter your two-factor authentication password',
    expiredError: 'The code has expired. Start over.',
    footer: '4SEND never shares your password or hands session data to the app.'
  }
};

type TextKey = keyof typeof TEXT.ru;

interface AppInfo {
  client: {
    id: string;
    name: string;
    website: string | null;
    public: boolean;
  };
  redirectUri: string;
  scopes: Array<{ id: string; title: string; description: string }>;
  codeExpiresIn: number;
}

interface CodeInputProps {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

function CodeInput({ value, label, disabled, onChange }: CodeInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const clean = value.replace(/\D/g, '').slice(0, 6);

  const handleChange = useCallback((index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) return;
    const next = `${clean.slice(0, index)}${digits}${clean.slice(index + 1)}`.replace(/\D/g, '').slice(0, 6);
    onChange(next);
    const focusIndex = Math.min(5, index + digits.length);
    refs.current[focusIndex]?.focus();
  }, [clean, onChange]);

  const handleKeyDown = useCallback((index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault();
      if (clean[index]) {
        onChange(`${clean.slice(0, index)}${clean.slice(index + 1)}`);
        refs.current[index]?.focus();
      } else if (index > 0) {
        onChange(clean.slice(0, index - 1));
        refs.current[index - 1]?.focus();
      }
      return;
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      refs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      refs.current[index + 1]?.focus();
    }
  }, [clean, onChange]);

  const handlePaste = useCallback((event: React.ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    onChange(digits);
    refs.current[Math.min(5, digits.length)]?.focus();
  }, [onChange]);

  return (
    <div className={styles.codeRow}>
      {Array.from({ length: 6 }, (_, index) => (
        <input
          key={index}
          ref={element => { refs.current[index] = element; }}
          className={styles.codeBox}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={index === 0}
          maxLength={1}
          value={clean[index] || ''}
          onChange={event => handleChange(index, event.target.value)}
          onKeyDown={event => handleKeyDown(index, event)}
          onPaste={handlePaste}
          disabled={disabled}
          aria-label={`${label} ${index + 1}`}
        />
      ))}
    </div>
  );
}

function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const data = error as Record<string, unknown>;
    if (typeof data.error_description === 'string' && data.error_description) return data.error_description;
    if (typeof data.error === 'string' && data.error && data.error !== 'Error') return data.error;
    if (typeof data.message === 'string' && data.message) return data.message;
  }
  return fallback;
}

export default function OAuthAuthorizePage() {
  const { lang, switchLanguage } = useI18n();
  const text = useCallback((key: TextKey, values?: Record<string, string | number>) => {
    let value = (lang === 'ru' ? TEXT.ru : TEXT.en)[key] || TEXT.ru[key] || key;
    if (values) {
      Object.entries(values).forEach(([name, replacement]) => {
        value = value.replace(new RegExp(`\\{${name}\\}`, 'g'), String(replacement));
      });
    }
    return value;
  }, [lang]);

  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const authParams = useMemo(() => {
    const result: Record<string, string> = {};
    PARAM_KEYS.forEach(key => {
      const value = params.get(key);
      if (value !== null) result[key] = value;
    });
    if (!result.response_type) result.response_type = 'code';
    return result;
  }, [params]);

  const [stage, setStage] = useState<'loading' | 'error' | 'login' | 'code' | 'success'>('loading');
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [requires2FA, setRequires2FA] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [maskedUsername, setMaskedUsername] = useState('');
  const [code, setCode] = useState('');
  const [expiresIn, setExpiresIn] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const redirectRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);
  const loadedRef = useRef(false);

  const request = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${API_BASE}${url}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Language': lang === 'ru' ? 'ru' : 'en',
        ...(init?.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw data;
    return data as T;
  }, [lang]);

  useEffect(() => {
    document.title = '4SEND · OAuth';
    if (loadedRef.current) return;
    loadedRef.current = true;
    const run = async () => {
      if (!authParams.client_id || !authParams.redirect_uri) {
        setError(text('fatal'));
        setStage('error');
        return;
      }
      try {
        const query = new URLSearchParams(authParams).toString();
        const data = await request<AppInfo>(`/oauth/authorize/info?${query}`);
        setInfo(data);
        setStage('login');
      } catch (err) {
        setError(errorMessage(err, text('fatal')));
        setStage('error');
      }
    };
    run();
  }, [authParams, request, text]);

  useEffect(() => {
    if (stage !== 'code') return;
    const timer = window.setInterval(() => {
      setExpiresIn(value => Math.max(0, value - 1));
      setResendIn(value => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage]);

  useEffect(() => () => {
    if (redirectTimerRef.current !== null) window.clearTimeout(redirectTimerRef.current);
  }, []);

  const goToRedirect = useCallback((url: string) => {
    if (redirectRef.current) return;
    redirectRef.current = true;
    setStage('success');
    redirectTimerRef.current = window.setTimeout(() => {
      window.location.replace(url);
    }, 350);
  }, []);

  const submitLogin = useCallback(async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (busy || !info) return;

    const login = username.trim().toLowerCase();
    if (!login || !password) {
      setError(text('credentialsError'));
      return;
    }
    if (requires2FA && !twoFactorPassword) {
      setError(text('twoFactorRequired'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const payload: Record<string, string> = {
        ...authParams,
        username: login,
        password
      };
      if (requires2FA) payload.twoFactorPassword = twoFactorPassword;
      const data = await request<{ requires2FA?: boolean; challenge?: string; maskedUsername?: string; expiresIn?: number; resendAfter?: number }>('/oauth/authorize/login', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (data.requires2FA) {
        setRequires2FA(true);
        setError('');
        return;
      }
      if (!data.challenge) {
        setError(text('fatal'));
        return;
      }
      setRequires2FA(false);
      setTwoFactorPassword('');
      setChallenge(data.challenge);
      setMaskedUsername(data.maskedUsername || login);
      setExpiresIn(data.expiresIn || info.codeExpiresIn || 600);
      setResendIn(data.resendAfter || 30);
      setCode('');
      setPassword('');
      setStage('code');
    } catch (err) {
      setError(errorMessage(err, text('fatal')));
    } finally {
      setBusy(false);
    }
  }, [authParams, busy, info, password, request, requires2FA, text, twoFactorPassword, username]);

  const submitCode = useCallback(async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (busy || !challenge) return;
    if (!/^\d{6}$/.test(code)) {
      setError(text('codeError'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const data = await request<{ redirectUrl: string }>('/oauth/authorize/verify', {
        method: 'POST',
        body: JSON.stringify({ challenge, code })
      });
      if (!data.redirectUrl) {
        setError(text('fatal'));
        return;
      }
      goToRedirect(data.redirectUrl);
    } catch (err) {
      const message = errorMessage(err, text('fatal'));
      const expired = err && typeof err === 'object' && (err as Record<string, unknown>).error === 'expired_token';
      setError(expired ? text('expiredError') : message);
      if (expired) {
        setStage('login');
        setChallenge('');
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }, [busy, challenge, code, goToRedirect, request, text]);

  const resendCode = useCallback(async () => {
    if (busy || !challenge || resendIn > 0) return;
    setBusy(true);
    setError('');
    try {
      const data = await request<{ expiresIn: number; resendAfter: number }>('/oauth/authorize/resend', {
        method: 'POST',
        body: JSON.stringify({ challenge })
      });
      setExpiresIn(data.expiresIn || 600);
      setResendIn(data.resendAfter || 30);
      setCode('');
    } catch (err) {
      setError(errorMessage(err, text('fatal')));
    } finally {
      setBusy(false);
    }
  }, [busy, challenge, request, resendIn, text]);

  const deny = useCallback(async () => {
    if (busy || !authParams.client_id || !authParams.redirect_uri) return;
    setBusy(true);
    setError('');
    try {
      const data = await request<{ redirectUrl: string }>('/oauth/authorize/deny', {
        method: 'POST',
        body: JSON.stringify({
          client_id: authParams.client_id,
          redirect_uri: authParams.redirect_uri,
          state: authParams.state || ''
        })
      });
      if (data.redirectUrl) goToRedirect(data.redirectUrl);
    } catch (err) {
      setError(errorMessage(err, text('fatal')));
      setBusy(false);
    }
  }, [authParams, busy, goToRedirect, request, text]);

  const resetToLogin = useCallback(() => {
    setStage('login');
    setChallenge('');
    setCode('');
    setMaskedUsername('');
    setError('');
  }, []);

  const toggleLang = useCallback(() => {
    switchLanguage(lang === 'ru' ? 'en' : 'ru');
  }, [lang, switchLanguage]);

  const websiteHost = useMemo(() => {
    if (!info?.client.website) return '';
    try {
      return new URL(info.client.website).hostname;
    } catch {
      return '';
    }
  }, [info]);

  const initial = (info?.client.name || '4').trim().charAt(0).toUpperCase();

  return (
    <div className={styles.screen}>
      <AuthPattern />
      <header className={styles.topbar}>
        <a className={styles.brand} href="/">
          <img src="/ico.png" alt="4SEND" width="34" height="34" />
          <span>4SEND</span>
        </a>
        <button type="button" className={styles.langButton} onClick={toggleLang}>
          {lang === 'ru' ? 'EN' : 'RU'}
        </button>
      </header>

      <main className={styles.content}>
        <section className={styles.card}>
          {'loading' === stage && (
            <div className={styles.stateBox}>
              <span className={styles.spinner} />
              <h1 className={styles.stateTitle}>{text('connecting')}</h1>
            </div>
          )}

          {'error' === stage && (
            <div className={styles.stateBox}>
              <div className={styles.errorIcon}>
                <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v6M12 17h.01" />
                </svg>
              </div>
              <h1 className={styles.stateTitle}>{text('fatal')}</h1>
              <p className={styles.stateText}>{error}</p>
              <a className={styles.secondaryButton} href="/">{text('close')}</a>
            </div>
          )}

          {info && stage !== 'loading' && stage !== 'error' && (
            <>
              <div className={styles.appRow}>
                <div className={styles.appIcon}>{initial}</div>
                <div className={styles.appMeta}>
                  <div className={styles.overline}>{text('signingIn')}</div>
                  <h1 className={styles.appName}>{info.client.name}</h1>
                  {websiteHost && (
                    <a className={styles.appSite} href={info.client.website || '#'} target="_blank" rel="noreferrer noopener">
                      {websiteHost}
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M7 17L17 7M9 7h8v8" />
                      </svg>
                    </a>
                  )}
                </div>
                <div className={styles.secureBadge} title={text('secure')}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="4" y="10" width="16" height="10" rx="2" />
                    <path d="M8 10V7a4 4 0 018 0v3" />
                  </svg>
                </div>
              </div>

              <p className={styles.lead}>{text('appAccess')}</p>

              <div className={styles.scopeBox}>
                <div className={styles.scopeTitle}>{text('willReceive')}</div>
                <div className={styles.scopeList}>
                  {info.scopes.map(scope => (
                    <div key={scope.id} className={styles.scopeItem}>
                      <span className={styles.check}>
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12l4 4L19 6" />
                        </svg>
                      </span>
                      <span>
                        <span className={styles.scopeName}>{scope.title}</span>
                        <span className={styles.scopeDescription}>{scope.description}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <div className={styles.privacyNote}>{text('privacyNote')}</div>
              </div>

              <div className={styles.steps}>
                <span className={`${styles.stepDot} ${stage === 'login' ? styles.stepActive : styles.stepDone}`}>1</span>
                <span className={`${styles.stepLine} ${stage === 'code' ? styles.stepLineActive : ''}`} />
                <span className={`${styles.stepDot} ${stage === 'code' ? styles.stepActive : ''}`}>2</span>
              </div>

              {stage === 'login' && (
                <form className={styles.form} onSubmit={submitLogin}>
                  <div className={styles.field}>
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="8" r="3.5" />
                      <path d="M5 20c0-3.3 3.1-6 7-6s7 2.7 7 6" />
                    </svg>
                    <input
                      type="text"
                      value={username}
                      onChange={event => setUsername(event.target.value.replace(/[^a-zA-Z]/g, '').toLowerCase().slice(0, 20))}
                      placeholder={text('username')}
                      aria-label={text('username')}
                      autoComplete="username"
                      autoCapitalize="off"
                      spellCheck={false}
                      disabled={busy}
                    />
                  </div>
                  <div className={styles.field}>
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="4" y="10" width="16" height="10" rx="2" />
                      <path d="M8 10V7a4 4 0 018 0v3" />
                    </svg>
                    <input
                      type="password"
                      value={password}
                      onChange={event => setPassword(event.target.value)}
                      placeholder={text('password')}
                      aria-label={text('password')}
                      autoComplete="current-password"
                      maxLength={30}
                      disabled={busy}
                    />
                  </div>
                  {requires2FA && (
                    <div className={`${styles.field} ${styles.twoFactorField}`}>
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3l7 3v6c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6l7-3z" />
                        <path d="M9 12l2 2 4-4" />
                      </svg>
                      <input
                        type="password"
                        value={twoFactorPassword}
                        onChange={event => setTwoFactorPassword(event.target.value)}
                        placeholder={text('twoFactor')}
                        aria-label={text('twoFactor')}
                        autoComplete="off"
                        maxLength={30}
                        disabled={busy}
                      />
                    </div>
                  )}
                  <button type="submit" className={styles.primaryButton} disabled={busy}>
                    {busy ? text('sending') : text('signIn')}
                  </button>
                  <button type="button" className={styles.denyButton} onClick={deny} disabled={busy}>
                    {text('cancel')}
                  </button>
                </form>
              )}

              {stage === 'code' && (
                <form className={styles.form} onSubmit={submitCode}>
                  <h2 className={styles.codeTitle}>{text('codeTitle')}</h2>
                  <div className={styles.accountPill}>
                    <span>{text('codeFor')}</span>
                    <strong>{maskedUsername}</strong>
                  </div>
                  <p className={styles.codeHint}>{text('codeSent')}</p>
                  <CodeInput value={code} label={text('codeLabel')} onChange={setCode} disabled={busy || expiresIn === 0} />
                  <div className={styles.codeMeta}>
                    <span className={expiresIn === 0 ? styles.expired : ''}>
                      {expiresIn === 0 ? text('expired') : text('expires', { s: `${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')}` })}
                    </span>
                    <button type="button" className={styles.linkButton} onClick={resendCode} disabled={busy || resendIn > 0 || expiresIn === 0}>
                      {resendIn > 0 ? text('resendIn', { s: resendIn }) : text('resend')}
                    </button>
                  </div>
                  <button type="submit" className={styles.primaryButton} disabled={busy || code.length !== 6 || expiresIn === 0}>
                    {busy ? text('checking') : text('confirm')}
                  </button>
                  <button type="button" className={styles.denyButton} onClick={resetToLogin} disabled={busy}>
                    {text('back')}
                  </button>
                </form>
              )}

              {stage === 'success' && (
                <div className={styles.stateBox}>
                  <div className={styles.successIcon}>
                    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12l4 4L19 6" />
                    </svg>
                  </div>
                  <h1 className={styles.stateTitle}>{text('success')}</h1>
                  <p className={styles.stateText}>{text('redirecting')}</p>
                </div>
              )}

              {error && <div className={styles.error} role="alert">{error}</div>}
            </>
          )}
        </section>
        <p className={styles.footer}>{text('footer')}</p>
      </main>
    </div>
  );
}
