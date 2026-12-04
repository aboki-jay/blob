import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import logo from '../../docs/email/assets/logo.png';
import { CodeEntry } from './CodeEntry';
import { Conversation } from './Conversation';
import { RecipientLanding } from './RecipientLanding';
import { call, isLink, leaveNotice, maybeSignedIn, parseShared, readPending, rememberLink, rememberedLink, requestCode, takeNotice, writePending, type Pending, type Shared } from './api';

/**
 * The recipients' page: from opening a shared link to reading the conversation.
 *
 * The same page is served for every link. Signed out, it shows the sign-in
 * screen and asks the server nothing about the link. Signed in, it asks the
 * server for the conversation, and the server decides: the conversation, "no
 * longer shared", or "sign in again". The address stays the same throughout,
 * so every retry is a retry of the same link.
 */

const GOOGLE = 'https://accounts.google.com/';
const GOOGLE_FAILED = 'Couldn’t sign in. Try again.';

/** The header of the sign-in screen, for the screens that come after it. */
function Frame({ children, onSignOut }: { children: ReactNode; onSignOut?: () => void }) {
  return <div className="recipient">
    <header className="recipient-header"><div>
      <img src={logo} alt="" />Blob
      {onSignOut && <button type="button" className="recipient-signout" onClick={onSignOut}>Sign out</button>}
    </div></header>
    <main className="recipient-stage">{children}</main>
  </div>;
}

type View =
  | { name: 'checking' }
  | { name: 'landing'; notice?: string }
  | { name: 'code' }
  | { name: 'open'; shared: Shared }
  | { name: 'ended' }
  | { name: 'failed' };

function SharedLink({ path }: { path: string }) {
  const [pending, setPending] = useState<Pending | null>(readPending);
  const [view, setView] = useState<View>(() => {
    const googleFailed = takeNotice();
    if (maybeSignedIn()) return { name: 'checking' };
    if (googleFailed) return { name: 'landing', notice: GOOGLE_FAILED };
    return readPending() ? { name: 'code' } : { name: 'landing' };
  });
  const pendingNow = useRef(pending);
  pendingNow.current = pending;

  function keep(next: Pending | null) {
    writePending(next);
    setPending(next);
  }

  /** Asks the server for the conversation. Only the server decides whether this person may read it. */
  const open = useCallback(async () => {
    setView({ name: 'checking' });
    const reply = await call('GET', `/shares/${path.slice('/t/'.length)}`);
    const shared = reply.status === 200 ? parseShared(reply.body) : null;
    if (shared) setView({ name: 'open', shared });
    else if (reply.status === 401) setView(pendingNow.current ? { name: 'code' } : { name: 'landing' });
    else if (reply.status === 410) setView({ name: 'ended' });
    else setView({ name: 'failed' });
  }, [path]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (view.name === 'checking') void open();
  }, [open, view.name]);

  // A timed link: at its deadline, ask again. The server's clock decides, not this one.
  const deadline = view.name === 'open' ? view.shared.expiresAt : null;
  useEffect(() => {
    if (deadline === null) return;
    const wait = deadline - Date.now() + 1000;
    if (wait > 2 ** 31 - 1) return;
    const timer = window.setTimeout(() => void open(), Math.max(wait, 0));
    return () => window.clearTimeout(timer);
  }, [deadline, open]);

  async function onGoogle() {
    const reply = await call('POST', '/sign-in/google/start', {});
    const address = reply.status === 200 && typeof reply.body?.url === 'string' ? reply.body.url : '';
    if (!address.startsWith(GOOGLE)) throw new Error('unavailable');
    rememberLink(path);
    window.location.assign(address);
    // Still here only if the person came back with the browser's Back button.
    await new Promise<void>((resolve) => window.addEventListener('pageshow', (event) => { if (event.persisted) resolve(); }));
  }

  async function onEmail(address: string) {
    const waiting = readPending();
    // The same address again while its code is still good: no second email, straight back to typing it in.
    if (waiting && waiting.email.toLowerCase() === address.toLowerCase() && !waiting.challenge.locked && waiting.challenge.expiresAt > Date.now()) {
      setPending(waiting);
      setView({ name: 'code' });
      return;
    }
    const challenge = await requestCode(address, waiting?.challenge.id);
    keep({ challenge, email: address });
    setView({ name: 'code' });
  }

  async function signOut() {
    await call('POST', '/sign-out', {});
    // Whatever the answer, check again: if the session did not end, the server still says who is signed in.
    if (maybeSignedIn()) void open();
    else setView({ name: 'landing' });
  }

  if (view.name === 'landing') {
    return <RecipientLanding onGoogle={onGoogle} onEmail={onEmail} initialAddress={pending?.email} initialNotice={view.notice} />;
  }
  if (view.name === 'code' && pending) {
    return <Frame>
      <CodeEntry pending={pending} onPending={keep} onLeave={() => setView({ name: 'landing' })}
        onSignedIn={() => { keep(null); void open(); }} />
    </Frame>;
  }
  if (view.name === 'open') return <Frame onSignOut={() => void signOut()}><Conversation shared={view.shared} /></Frame>;
  if (view.name === 'ended') {
    return <Frame onSignOut={() => void signOut()}>
      <section className="recipient-message-card"><h1>This conversation is no longer shared.</h1></section>
    </Frame>;
  }
  if (view.name === 'failed') {
    return <Frame>
      <section className="recipient-message-card">
        <h1>Couldn’t open this conversation.</h1>
        <p>Check your connection. You’re still signed in.</p>
        <button type="button" className="recipient-primary" onClick={() => void open()}>Try again</button>
      </section>
    </Frame>;
  }
  return <Frame><p className="recipient-waiting" role="status">Opening…</p></Frame>;
}

/** Where Google sends the browser back to. Hands Google's answer to the server, then returns to the link. */
function GoogleReturn() {
  const [stuck, setStuck] = useState<'signed-in' | 'failed' | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const answer = new URLSearchParams(window.location.hash.slice(1));
    // Google's note is in the address. Take it out of the address bar and the history at once.
    window.history.replaceState(null, '', window.location.pathname);
    const back = rememberedLink();
    void (async () => {
      // With no note (the person pressed Cancel at Google) this still tells the server to forget the sign-in it was waiting for.
      const reply = await call('POST', '/sign-in/google', { idToken: answer.get('id_token') ?? '', state: answer.get('state') ?? '' });
      const signedIn = reply.status === 200 && reply.body?.ok === true;
      // Cancelling is not a failure: back where they were, with no message.
      if (!signedIn && answer.get('error') !== 'access_denied') leaveNotice();
      if (back) window.location.replace(back);
      else setStuck(signedIn ? 'signed-in' : 'failed');
    })();
  }, []);

  return <Frame>
    {stuck ? <section className="recipient-message-card">
      <h1>{stuck === 'signed-in' ? 'You’re signed in.' : 'Couldn’t sign in.'}</h1>
      <p>Open your shared link again to continue.</p>
    </section> : <p className="recipient-waiting" role="status">Signing in…</p>}
  </Frame>;
}

export function App() {
  const path = window.location.pathname;
  if (path === '/auth/google') return <GoogleReturn />;
  // Anywhere else (the local preview) there is no link to open: the screen alone, with sign-in switched off.
  return isLink(path) ? <SharedLink path={path} /> : <RecipientLanding />;
}
