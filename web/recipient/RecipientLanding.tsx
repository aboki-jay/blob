import { useRef, useState } from 'react';
import logo from '../../docs/email/assets/logo.png';
import google from '../../assets/icons/google-g.png';
import pip from './assets/pip.svg';
import sprout from './assets/sprout.svg';
import sunny from './assets/sunny.svg';
import flower from './assets/flower.svg';
import './landing.css';

export interface RecipientLandingProps {
  onGoogle?: () => Promise<void>;
  onEmail?: (address: string) => Promise<void>;
  /** An address to start with, when someone comes back from the code screen to change it. */
  initialAddress?: string;
  /** A message to start with, when a sign-in begun on this page did not finish. */
  initialNotice?: string;
}

function IllustratedTags() {
  return <ul className="recipient-tags" aria-label="What you can do with Blob">
    <li className="pin">Pin a comment<img src={pip} alt="" /></li>
    <li className="share">Share the link<img src={sprout} alt="" /></li>
    <li className="reply">Reply in context<img src={sunny} alt="" /></li>
  </ul>;
}

export function RecipientLanding({ onGoogle, onEmail, initialAddress = '', initialNotice = '' }: RecipientLandingProps) {
  const [address, setAddress] = useState(initialAddress);
  const [pending, setPending] = useState<'google' | 'email' | null>(null);
  const [notice, setNotice] = useState(initialNotice);
  const inFlight = useRef(false);

  async function start(method: 'google' | 'email') {
    if (inFlight.current) return;
    const action = method === 'google' ? onGoogle : onEmail && (() => onEmail(address.trim()));
    if (!action) {
      setNotice('Sign-in is unavailable in this preview.');
      return;
    }
    inFlight.current = true;
    setPending(method);
    setNotice('');
    try {
      await action();
    } catch {
      setNotice('Couldn’t start sign-in. Please try again.');
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  return <div className="recipient">
    <header className="recipient-header"><div><img src={logo} alt="" />Blob</div></header>
    <main className="recipient-layout">
      <section className="recipient-card" aria-labelledby="recipient-heading">
        <h1 id="recipient-heading">Open this <span>conversation</span></h1>
        <p className="recipient-intro">Sign in to read the comment and add a reply.</p>
        <button type="button" className="recipient-google" disabled={!!pending} onClick={() => void start('google')}>
          <img src={google} alt="" />{pending === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </button>
        <div className="recipient-divider">or</div>
        <form onSubmit={event => { event.preventDefault(); void start('email'); }}>
          <label htmlFor="recipient-email">Email address</label>
          <input id="recipient-email" type="email" autoComplete="email" required placeholder="you@example.com"
            value={address} readOnly={!!pending} onChange={event => { setAddress(event.target.value); setNotice(''); }} />
          <button className="recipient-primary" disabled={!!pending}>{pending === 'email' ? 'Requesting code…' : 'Email me a code'}</button>
        </form>
        <p role="status" className="recipient-status">{notice}</p>
      </section>
      <div className="recipient-art"><IllustratedTags /></div>
      <img className="recipient-flower" src={flower} alt="" />
    </main>
  </div>;
}
