import { useEffect, useId, useRef, useState } from 'react';
import check from '@/assets/icons/check.svg?raw';
import globe from '@/assets/icons/globe.svg?raw';
import google from '@/assets/icons/google-g.png?inline';
import pin from '@/assets/icons/location-pin.svg?raw';
import share from '@/assets/icons/share.svg?raw';
import warning from '@/assets/icons/warning.svg?raw';
import type { AccountControls } from './client';
import { initials, plural } from './format';
import { Avatar, Button, Icon, icons } from './ui';

export type ExpiryDays = null | 7 | 14 | 30;
export type ShareRecord =
  | { kind: 'local' }
  | { kind: 'ended'; otherReplies: number }
  | { kind: 'active'; url: string; expiresAt: number | null; otherReplies: number };

/** Scoped to the current account and thread. Successful writes update the caller's record/account. */
export interface ShareActions {
  create(days: ExpiryDays, includeOtherReplies: boolean): Promise<{ url: string } | 'rejected'>;
  stop(): Promise<void>;
  rename(name: string): Promise<void>;
}

export interface ShareSheetProps {
  record: ShareRecord;
  actions?: ShareActions;
  account: AccountControls;
  fromPointer: boolean;
  ownReplies: number;
  pageDetail: string;
  anchorLabel: string;
  onClose(): void;
}

const dateLabel = (ms: number) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
const firstNameNeeded = (name: string | undefined) => name === 'Blob user' || !name?.trim();

export function ShareIcon() { return <Icon svg={share} />; }

export function ShareSheet({ record, actions, account, fromPointer, ownReplies, pageDetail, anchorLabel, onClose }: ShareSheetProps) {
  const heading = useId();
  const panel = useRef<HTMLElement>(null);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<ExpiryDays>(null);
  const [include, setInclude] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState('');
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [emailHelp, setEmailHelp] = useState(false);
  const guest = !account.account;
  const who = account.account?.name ?? '';
  const [editing, setEditing] = useState(!guest && firstNameNeeded(who));
  const [name, setName] = useState(firstNameNeeded(who) ? '' : who);
  const wasGuest = useRef(guest);
  const nameField = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    const drawer = dialog.closest('.drawer');
    const siblings = [...(drawer?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.contains(dialog) && !el.inert);
    const root = dialog.getRootNode() as Document | ShadowRoot;
    const origin = root.activeElement;
    siblings.forEach(el => { el.inert = true; });
    dialog.focus();
    return () => {
      siblings.forEach(el => { el.inert = false; });
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
    };
  }, []);
  useEffect(() => { if (editing) nameField.current?.focus(); }, [editing]);
  useEffect(() => {
    if (wasGuest.current !== guest) closeRef.current();
    wasGuest.current = guest;
  }, [guest]);

  async function operation(work: () => Promise<void>, failure: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await work(); } catch { setError(failure); }
    finally { lock.current = false; setBusy(false); }
  }
  async function copyLink(url: string) {
    try { await navigator.clipboard.writeText(url); setCopy('copied'); }
    catch { setCopy('manual'); }
  }
  function saveName() {
    const value = name.trim();
    if (!actions || !value || value.length > 60) return;
    void operation(async () => { await actions.rename(value); setEditing(false); }, 'Couldn’t save your name. Try again.');
  }
  const close = () => { if (!lock.current) onClose(); };
  const active = record.kind === 'active';
  const stop = active && confirmStop;
  const again = record.kind === 'ended';
  const shareFailed = error === 'rejected' || error === 'unknown';
  const title = guest ? 'Sign in to share' : stop ? 'Stop sharing?' : active ? 'This conversation is shared' : again ? 'Share again' : 'Share this conversation';
  // After a view change, the button that had focus can disappear from the dialog.
  useEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    const root = dialog.getRootNode() as Document | ShadowRoot;
    if (!dialog.contains(root.activeElement)) dialog.focus();
  }, [title, editing, busy]);

  return <div className="share-scrim" data-pointer-entry={fromPointer} onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={heading} className="share-sheet"
      onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
        if (e.key !== 'Tab') return;
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'));
        const first = items[0], last = items.at(-1);
        if (!first || !last) { e.preventDefault(); return; }
        if (e.shiftKey && (e.target === first || e.target === panel.current)) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
      }}>
      <header><h2 id={heading}>{title}</h2><button type="button" className="share-close" aria-label="Close share panel" disabled={busy} onClick={close}><Icon svg={icons.x} /></button></header>
      {guest ? <>
        <p>Sharing needs an account, so the people you share with can see who wrote what.</p>
        <div className="share-stack"><Button variant="outline" disabled={!account.available || account.busy} onClick={() => void account.signIn()}><img src={google} alt="" width="16" height="16" />Continue with Google</Button>
          <Button disabled={!account.available || account.busy} onClick={() => setEmailHelp(true)}>Email me a code</Button></div>
        {emailHelp && <p role="status">Open Blob from the Chrome toolbar, choose Sign in, then enter your email address.</p>}
        {!account.available && <p className="muted">Sign-in is unavailable in this build.</p>}
        {account.failed && <p role="alert">Couldn’t sign in. Try again.</p>}
        <p className="muted t12">Signing in uploads nothing. You come back to this conversation afterwards, and it is shared only when you press Share.</p>
        <Button variant="text" onClick={close}>Not now</Button>
      </> : stop ? <>
        <p>The link stops working straight away, for everyone who has it, and the shared copy is deleted.</p>
        {record.otherReplies > 0 && <div className="share-warning"><Icon svg={warning} /><div><strong>{plural(record.otherReplies, 'reply', 'replies')} from other people will be deleted too</strong><p>They cannot be brought back, and the people who wrote them are not told.</p></div></div>}
        <p className="muted">Your own comment and replies stay on this device. You can share again later; that makes a new link.</p>
        <div className="share-actions"><Button variant="outline" disabled={busy} onClick={() => { setConfirmStop(false); setError(''); }}>Keep sharing</Button>
          <Button variant="danger" disabled={busy || !actions} onClick={() => actions && void operation(async () => { await actions.stop(); onClose(); }, 'Couldn’t confirm that sharing stopped. Try again.')}>{busy ? 'Stopping…' : 'Stop sharing'}</Button></div>
      </> : active ? <>
        <div className="share-url"><input aria-label="Shared link" readOnly value={record.url} onFocus={e => e.target.select()} /><Button variant="soft" onClick={() => void copyLink(record.url)}>{copy === 'copied' ? 'Copied' : 'Copy link'}</Button></div>
        {copy === 'manual' && <p role="status">Select the link and copy it manually.</p>}
        <dl>{[['Link expires', record.expiresAt === null ? 'Until I stop sharing' : dateLabel(record.expiresAt)], ['Sharing as', who], ['Who can open it', 'Anyone with the link who signs in'], ['Replies', record.otherReplies + ' from other people']].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p className="muted t12">New replies appear when you open or refresh this conversation.</p>
        <div className="share-between"><Button variant="danger-text" disabled={!actions} onClick={() => setConfirmStop(true)}>Stop sharing</Button><Button onClick={close}>Done</Button></div>
      </> : <>
        {again && <p className="muted">The earlier link no longer works. Sharing again makes a new link; send that one.</p>}
        {shareFailed && <div className="share-error" role="alert"><Icon svg={warning} /><div><strong>Couldn’t share</strong><p>{error === 'rejected' ? 'Nothing was uploaded. Your comment is still only on this device.' : 'The sharing result could not be confirmed. Please try again.'}</p></div></div>}
        <div className="share-as">{editing ? <>
          <label htmlFor={heading+'-name'}>Sharing as</label>
          <form onSubmit={e => { e.preventDefault(); saveName(); }}><Avatar letters={initials(who!)} small />
            <input ref={nameField} id={heading+'-name'} value={name} onChange={e => setName(e.target.value)} maxLength={60} disabled={busy} />
            <Button variant="text" disabled={busy} onClick={() => { if (firstNameNeeded(who)) close(); else setEditing(false); setError(''); }}>Cancel</Button>
            <Button variant="soft" type="submit" disabled={busy || !actions || !name.trim()}>Save</Button></form>
          <small>This changes your name on everything you’ve shared.</small>
        </> : <div className="share-person"><Avatar small letters={initials(who!)} /><div><small>Sharing as</small><strong>{who}</strong></div><Button variant="text" disabled={busy} onClick={() => { setName(who!); setEditing(true); }}>Change name</Button></div>}</div>
        {!shareFailed && <div className="share-details"><h3>WHAT WILL BE SHARED</h3>
          {[[icons.file, ownReplies ? 'Your comment and '+plural(ownReplies,'reply','replies') : 'Your comment', 'The words, and who wrote them'],[globe,'The page’s address and title',pageDetail],[pin,'Where the pin is',anchorLabel]].map(([icon,label,detail]) => <div className="share-detail" key={label}><span><Icon svg={icon!} /></span><div><strong>{label}</strong><small>{detail}</small></div></div>)}
          <small>Nothing else from the page, and never a screenshot.</small></div>}
        {again && record.otherReplies > 0 && <label className="share-include"><input type="checkbox" checked={include} disabled={busy} onChange={e => setInclude(e.target.checked)} /><span>Also include {plural(record.otherReplies,'reply','replies')} other people wrote<small>Their words and names would be shown to whoever gets the new link. They are not asked.</small></span></label>}
        <div className="share-expiry"><strong>Link expires</strong><div role="group" aria-label="Link expires">{([null,7,14,30] as const).map(value => <button type="button" key={value ?? 'never'} aria-pressed={days===value} disabled={busy} onClick={() => setDays(value)}>{days===value && <Icon svg={check} />}{value ? value+' days' : 'Until I stop sharing'}</button>)}</div>
          <small>{days === null ? 'The link works until you press Stop sharing.' : 'Ends '+dateLabel(Date.now()+days*86400000)+'. Then the link stops working and the shared copy is deleted, replies included, as if you had pressed Stop sharing. Your own copy stays on this device.'}</small></div>
        <div className="share-actions">{shareFailed && <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>}
          <Button disabled={!actions || busy || editing || firstNameNeeded(who)} onClick={() => actions && void operation(async () => {
            const result = await actions.create(days, again && include);
            if (result === 'rejected') setError('rejected'); else await copyLink(result.url);
          }, 'unknown')}><ShareIcon />{busy && !editing ? 'Sharing…' : 'Share and copy link'}</Button></div>
        <small className="share-caption">{!actions ? 'Sharing is unavailable in this build.' : editing ? 'Save your name to share.' : 'Anyone who has the link and signs in can read and reply.'}</small>
      </>}
      {error && !shareFailed && <p className="danger" role="alert">{error}</p>}
    </section>
  </div>;
}
