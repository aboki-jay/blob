import { useEffect, useRef, useState } from 'react';
import { requestCode, verifyCode, type Pending } from './api';

/**
 * Typing in the emailed code. The rules and the wording are the popup's
 * (entrypoints/popup/auth/EmailAuth.tsx), so signing in reads the same in
 * both places. The digits live only in this screen: never stored, never logged.
 */

type Notice = 'resent' | 'resend-failed' | 'incorrect' | 'interrupted' | null;
const messages: Record<Exclude<Notice, null>, string> = {
  resent: 'New code sent. Use the most recent code.',
  'resend-failed': 'Couldn’t resend. Your previous code still works.',
  incorrect: 'That code didn’t work. Check your most recent code.',
  interrupted: 'Couldn’t confirm sign-in.',
};

export function CodeEntry({ pending, onPending, onSignedIn, onLeave }: {
  pending: Pending;
  /** Called when the waiting code changes: a new one was sent, or this one ran out. */
  onPending: (next: Pending) => void;
  onSignedIn: () => void;
  /** Back to the first screen, to change the address or use Google. The code keeps its deadline. */
  onLeave: () => void;
}) {
  const { challenge } = pending;
  const [digits, setDigits] = useState('');
  const [work, setWork] = useState<'verify' | 'resend' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [now, setNow] = useState(Date.now);
  const running = useRef(false);
  /** Names one try of one code, so a retry after a lost connection counts once. */
  const attempt = useRef('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const expired = now >= challenge.expiresAt;
  const stopped = expired || !!challenge.locked;
  const seconds = Math.max(0, Math.ceil((challenge.resendAt - now) / 1000));
  const countdown = `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
  const busy = work !== null;
  const terminal = stopped && notice !== 'interrupted' && work !== 'verify';

  useEffect(() => {
    if (!terminal && !busy) input.current?.focus();
  }, [terminal, busy]);

  function begin(next: 'verify' | 'resend') {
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

  async function verify(value: string, retry: boolean) {
    if (value.length !== 6 || (!retry && stopped) || !begin('verify')) return;
    if (!retry) attempt.current = crypto.randomUUID();
    try {
      const result = await verifyCode(challenge.id, value, attempt.current);
      if (result === 'accepted') {
        onSignedIn();
        return;
      }
      attempt.current = '';
      setDigits('');
      if (result === 'expired') onPending({ ...pending, challenge: { ...challenge, expiresAt: Math.min(challenge.expiresAt, Date.now()) } });
      else if (result === 'locked') onPending({ ...pending, challenge: { ...challenge, locked: true } });
      else setNotice('incorrect');
    } catch {
      // Unknown whether the server saw it. Keep the digits and offer the same try again.
      setNotice('interrupted');
    } finally {
      finish();
    }
  }

  async function resend() {
    if (seconds > 0 || !begin('resend')) return;
    try {
      const next = await requestCode(pending.email, challenge.id);
      attempt.current = '';
      setDigits('');
      onPending({ ...pending, challenge: next });
      setNotice('resent');
    } catch {
      setNotice('resend-failed');
    } finally {
      finish();
    }
  }

  return <section className="recipient-card recipient-code" aria-labelledby="recipient-code-heading">
    <button type="button" className="recipient-link recipient-back" disabled={busy} onClick={onLeave}>‹ Change email</button>
    <p className="recipient-sent">Sent to <strong>{challenge.maskedEmail}</strong></p>
    <h1 id="recipient-code-heading">{terminal ? (expired ? 'Your code has expired' : 'Too many attempts') : 'Enter the 6-digit code'}</h1>
    {terminal ? <p className="recipient-note">Request a new code to continue.</p> :
      <input ref={input} className="recipient-digits" aria-label="6-digit verification code" aria-invalid={notice === 'incorrect'}
        inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={digits} readOnly={busy || notice === 'interrupted'}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text').replace(/[\s-]/g, '');
          if (busy || notice === 'interrupted' || !/^\d{6}$/.test(pasted)) return;
          event.preventDefault();
          setDigits(pasted);
          void verify(pasted, false);
        }}
        onChange={(event) => {
          const value = event.target.value.replace(/\D/g, '').slice(0, 6);
          setDigits(value);
          setNotice(null);
          if (value.length === 6) void verify(value, false);
        }} />}
    {work === 'verify' ? <p role="status" className="recipient-note">Verifying code…</p> : <>
      {notice && <p role={notice === 'resent' ? 'status' : 'alert'} className={notice === 'resent' ? 'recipient-note' : 'recipient-problem'}>
        {notice === 'resend-failed' && terminal ? 'Couldn’t send a new code. Try again.' : messages[notice]}
      </p>}
      {notice === 'interrupted' ? <button type="button" className="recipient-link" disabled={busy} onClick={() => void verify(digits, true)}>Retry</button> : <>
        {!terminal && !notice && <p className="recipient-note">Didn’t receive it?</p>}
        <button type="button" className="recipient-link" disabled={busy || seconds > 0} onClick={() => void resend()}>
          {work === 'resend' ? 'Sending code…' : notice === 'resend-failed' ? 'Try again' : terminal ? 'Send a new code' : 'Resend code'}{seconds > 0 && ` in ${countdown}`}
        </button>
      </>}
      {!terminal && <button type="button" className="recipient-link" disabled={busy} onClick={onLeave}>Use another sign-in method</button>}
    </>}
  </section>;
}
