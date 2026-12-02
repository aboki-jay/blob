import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/entrypoints/popup/popup.css';
import { EmailAuth, type Challenge, type EmailService } from '@/entrypoints/popup/auth/EmailAuth';
import { PopupHome } from '@/entrypoints/popup/Popup';
import { SiteTile } from '@/overlay/ui';
import { loadFonts } from '@/overlay/fonts';
import './preview.css';

const starts = ['Choose a method', 'Resume a code', 'Ready to resend', 'Code expired', 'Attempt limit · waiting', 'Attempt limit · ready', 'Signed-in popup'] as const;
type Start = typeof starts[number];
const outcomes = ['Success', 'Send or resend fails', 'Incorrect code', 'Fifth wrong attempt', 'Verification interrupted', 'Google cancelled', 'Google failed'] as const;
type Outcome = typeof outcomes[number];
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 850));

function challenge(email: string, start: Start): Challenge {
  const [name, domain] = email.split('@');
  return {
    id: crypto.randomUUID(),
    maskedEmail: `${name?.slice(0, 1)}•••@${domain}`,
    expiresAt: Date.now() + (start === 'Code expired' ? 0 : 600_000),
    resendAt: Date.now() + (start === 'Attempt limit · waiting' ? 15_000 : start === 'Resume a code' ? 50_000 : 0),
    locked: start.startsWith('Attempt limit'),
  };
}

function Session({ start, outcome, reset }: { start: Start; outcome: Outcome; reset: () => void }) {
  const [resume] = useState(() => start === 'Choose a method' ? undefined : challenge('jo@example.com', start));
  const [done, setDone] = useState(start === 'Signed-in popup' ? 'verified' : '');
  const [lasting, setLasting] = useState(false);
  const [pageMessage, setPageMessage] = useState('');
  const address = useRef('jo@example.com');
  const service: EmailService = {
    async send(email) {
      await pause();
      if (outcome === 'Send or resend fails') throw new Error('Preview send failure');
      address.current = email;
      return { ...challenge(email, 'Resume a code'), resendAt: Date.now() + 60_000 };
    },
    resend() { return this.send(address.current); },
    async verify() {
      await pause();
      if (outcome === 'Verification interrupted') throw new Error('Preview response lost');
      if (outcome === 'Incorrect code') return 'incorrect';
      if (outcome === 'Fifth wrong attempt') return 'locked';
      return 'accepted';
    },
  };
  const site = <div className="site"><SiteTile letter="E" /><span className="site__text">
    <span className="site__title">Example website</span><span className="site__url">https://example.com</span></span></div>;
  const recent = <nav className="recent"><h2>Recent websites <span>(1)</span></h2><ul><li>example.com (1)</li></ul></nav>;
  if (done === 'verified') return <PopupHome siteCard={site} recentSites={recent} who={{ name: 'Jo Rivers' }}
    ready={{ showing: false, lasting }} here={0} host="example.com" note={pageMessage ? { tone: 'info', text: pageMessage } : null}
    canSignIn onSignIn={reset} onSignOut={() => setDone('Signed out of the preview.')} onToggleSite={() => setLasting(!lasting)}
    onOpen={() => setPageMessage('Page actions are available in the extension.')} />;
  if (done) return <section className="preview-finish"><p role="status">{done}</p><button onClick={reset}>Start again</button></section>;
  return <EmailAuth service={service} resume={resume} initialEmail={resume ? address.current : ''} onBack={() => setDone('Returned to the welcome screen.')}
    onAuthenticated={() => setDone('verified')}
    onGoogle={async () => { await pause(); return outcome === 'Google cancelled' ? 'cancelled' : outcome === 'Google failed' ? 'failed' : 'signed-in'; }}
    site={site} recent={recent} />;
}

function Preview() {
  const [start, setStart] = useState<Start>(starts[0]);
  const [outcome, setOutcome] = useState<Outcome>(outcomes[0]);
  const [revision, setRevision] = useState(0);
  const reset = () => setRevision(n => n + 1);
  return <>
    <header className="preview-controls"><h1>Authentication preview</h1>
      <p>Local visual QA. Use a sample address and any six digits. No emails or sign-in requests are sent.</p>
      <label>Start at<select value={start} onChange={e => { setStart(e.target.value as Start); reset(); }}>{starts.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Request outcome<select value={outcome} onChange={e => setOutcome(e.target.value as Outcome)}>{outcomes.map(o => <option key={o}>{o}</option>)}</select></label>
      <button onClick={reset}>Restart</button>
    </header>
    <Session key={revision} start={start} outcome={outcome} reset={reset} />
  </>;
}
loadFonts();
createRoot(document.getElementById('root')!).render(<Preview />);
