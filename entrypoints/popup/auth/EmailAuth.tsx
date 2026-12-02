import { useEffect, useRef, useState, type ReactNode } from 'react';
import googleMark from '@/assets/icons/google-g.png?inline';
import { Icon, icons } from '@/overlay/ui';
import './auth.css';

export interface Challenge {
  id: string;
  maskedEmail: string;
  expiresAt: number;
  resendAt: number;
  locked?: boolean;
}

export type VerifyResult = 'accepted' | 'incorrect' | 'expired' | 'locked';
export interface EmailService {
  send(email: string, previousId?: string): Promise<Challenge>;
  resend(id: string): Promise<Challenge>;
  verify(id: string, code: string, attemptId: string): Promise<VerifyResult>;
}

export type GoogleResult = 'signed-in' | 'cancelled' | 'failed';
type Work = 'send' | 'resend' | 'verify' | 'google' | null;
type Notice = 'send-failed' | 'change-failed' | 'resent' | 'resend-failed' | 'incorrect' | 'interrupted' | 'google-failed' | null;
const messages: Record<Exclude<Notice, null>, string> = {
  'send-failed': 'Couldn’t send your code. Retry or use Google.',
  'change-failed': 'Couldn’t send to this address. Try again.',
  resent: 'New code sent. Use the most recent code.',
  'resend-failed': 'Couldn’t resend. Your previous code still works.',
  incorrect: 'That code didn’t work. Check your most recent code.',
  interrupted: 'Couldn’t confirm sign-in.',
  'google-failed': 'Couldn’t sign in. Try again.',
};

export function EmailAuth({ service, resume, initialEmail = '', googleFailed = false, onGoogle, onAuthenticated, onBack, site, recent }: {
  service?: EmailService;
  resume?: Challenge;
  initialEmail?: string;
  googleFailed?: boolean;
  onGoogle: () => Promise<GoogleResult>;
  onAuthenticated: () => void;
  onBack: () => void;
  site?: ReactNode;
  recent?: ReactNode;
}) {
  const [screen, setScreen] = useState<'method' | 'change' | 'code'>(resume ? 'code' : 'method');
  const [challenge, setChallenge] = useState(resume);
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState(initialEmail);
  const [touched, setTouched] = useState(false);
  const [digits, setDigits] = useState('');
  const [work, setWork] = useState<Work>(null);
  const running = useRef(false);
  const attempt = useRef('');
  const [notice, setNotice] = useState<Notice>(googleFailed ? 'google-failed' : null);
  const [now, setNow] = useState(Date.now);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (screen !== 'code' || !challenge) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [screen, challenge]);

  const expired = !!challenge && now >= challenge.expiresAt;
  const stopped = expired || !!challenge?.locked;
  const seconds = Math.max(0, Math.ceil(((challenge?.resendAt ?? 0) - now) / 1000));
  const countdown = `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const invalid = touched && !!email && !validEmail;
  const busy = work !== null;

  function begin(next: Work) {
    if (running.current) return false;
    running.current = true;
    setWork(next);
    setNotice(null);
    return true;
  }
  function finish() {
    running.current = false;
    setWork(null);
    setNow(Date.now());
  }
  function openScreen(next: typeof screen) {
    setScreen(next);
    setNotice(next === 'code' && attempt.current && digits.length === 6 ? 'interrupted' : null);
    setTouched(false);
    setNow(Date.now());
  }
  async function sendCode(resend: boolean) {
    if (!service || (resend ? !challenge || seconds > 0 : !validEmail) || !begin(resend ? 'resend' : 'send')) return;
    try {
      const next = resend && challenge ? await service.resend(challenge.id) : await service.send(email.trim(), challenge?.id);
      if (!resend) setSentTo(email.trim());
      setChallenge(next);
      setDigits('');
      attempt.current = '';
      openScreen('code');
      if (resend) setNotice('resent');
    } catch {
      setNotice(resend ? 'resend-failed' : screen === 'change' ? 'change-failed' : 'send-failed');
    } finally { finish(); }
  }
  async function verify(value: string, retry: boolean) {
    if (!service || !challenge || value.length !== 6 || (!retry && stopped) || !begin('verify')) return;
    if (!retry) attempt.current = crypto.randomUUID();
    try {
      const result = await service.verify(challenge.id, value, attempt.current);
      if (result === 'accepted') { onAuthenticated(); return; }
      attempt.current = '';
      setDigits('');
      if (result === 'expired') setChallenge({ ...challenge, expiresAt: Date.now() });
      else if (result === 'locked') setChallenge({ ...challenge, locked: true });
      else setNotice('incorrect');
    } catch {
      setNotice('interrupted');
    } finally { finish(); }
  }
  async function google() {
    if (!begin('google')) return;
    try {
      const result = await onGoogle();
      if (result === 'signed-in') onAuthenticated();
      else if (result === 'failed') setNotice('google-failed');
      else if (challenge) openScreen('code');
    } catch { setNotice('google-failed'); }
    finally { finish(); }
  }
  const codeScreen = screen === 'code' && challenge;
  const terminal = stopped && notice !== 'interrupted' && work !== 'verify';
  useEffect(() => {
    if (codeScreen && !terminal && !busy) codeInput.current?.focus();
  }, [codeScreen, terminal, busy]);
  const feedback = notice && <p className={notice === 'resent' ? 'auth-status' : 'auth-error'} role={notice === 'resent' ? 'status' : 'alert'}>
    {notice === 'resend-failed' && terminal ? 'Couldn’t send a new code. Try again.' : messages[notice]}
  </p>;

  return <main className="popup auth-popup">
    <section className={`card auth-card${codeScreen ? ' auth-card--code' : ''}`}>
      <div className="card__top">
        {codeScreen ? <button className="auth-back" disabled={busy} onClick={() => { setEmail(sentTo); openScreen('change'); }}>‹  Change email</button> :
          <>{site}<button className="auth-back" disabled={busy} onClick={() => challenge ? openScreen('code') : onBack()}>Back</button></>}
      </div>
      {codeScreen ? <div className="auth-code">
        <p>Sent to <strong>{challenge.maskedEmail}</strong></p>
        <h1>{terminal ? expired ? 'Your code has expired' : 'Too many attempts' : 'Enter the 6-digit code'}</h1>
        {terminal ? <p>Request a new code to continue.</p> : <div className="auth-digits">
          <input ref={codeInput} aria-label="6-digit verification code" aria-invalid={notice === 'incorrect'} inputMode="numeric" autoComplete="one-time-code"
            onPaste={e => {
              const pasted = e.clipboardData.getData('text').replace(/[\s-]/g, '');
              if (busy || notice === 'interrupted' || !/^\d{6}$/.test(pasted)) return;
              e.preventDefault();
              setDigits(pasted);
              void verify(pasted, false);
            }}
            value={digits} readOnly={busy || notice === 'interrupted'} onChange={e => {
              const value = e.target.value.replace(/\D/g, '').slice(0, 6);
              setDigits(value);
              setNotice(null);
              if (value.length === 6) void verify(value, false);
            }} />
          {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true" data-current={i === Math.min(digits.length, 5)}>{digits[i]}</span>)}
        </div>}
        {work === 'verify' ? <p role="status">Verifying code…</p> : <>
          {feedback}
          {notice === 'interrupted' ? <button className="auth-link" disabled={busy} onClick={() => void verify(digits, true)}>Retry</button> : <>
            {!terminal && !notice && <p>Didn’t receive it?</p>}
            <button className="auth-link" disabled={busy || seconds > 0 || !service} onClick={() => void sendCode(true)}>
              {work === 'resend' ? 'Sending code…' : notice === 'resend-failed' ? 'Try again' : terminal ? 'Send a new code' : 'Resend code'}{seconds > 0 && ` in ${countdown}`}
            </button>
          </>}
          {!terminal && <button className="auth-link" disabled={busy} onClick={() => openScreen('method')}>Use another sign-in method</button>}
        </>}
      </div> : <form className="auth-method" noValidate onSubmit={e => { e.preventDefault(); setTouched(true); void sendCode(false); }}>
        <label htmlFor="blob-auth-email">Email</label>
        <input id="blob-auth-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} disabled={busy || !service}
          aria-invalid={invalid} aria-describedby={invalid || notice || !service ? 'auth-message' : undefined}
          onChange={e => { setEmail(e.target.value); setNotice(null); }} onBlur={() => setTouched(true)} />
        <div id="auth-message">{invalid ? <p className="auth-error">Enter a complete email address.</p> : feedback}
          {!service && <p className="auth-status">Email codes aren’t available yet. Continue with Google.</p>}</div>
        <button className="btn btn--primary" disabled={!service || !validEmail || busy}>
          {work === 'send' ? 'Sending code…' : notice === 'send-failed' || notice === 'change-failed' ? 'Try again' : 'Email me a code'}
        </button>
        <div className="auth-divider">Or continue with</div>
        <button className="btn btn--google" type="button" disabled={busy} onClick={() => void google()}>
          <img src={googleMark} width="18" height="18" alt="" />Continue with Google
        </button>
      </form>}
      {!codeScreen && recent}
    </section>
    <footer className="footer"><span className="footer__brand"><Icon svg={icons.mascot} />Blob</span></footer>
  </main>;
}
