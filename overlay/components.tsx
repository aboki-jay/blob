import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { OVERLAY_TAG, elementsInBox, type Box } from '@/lib/anchor';
import { THEMES, type AnchorDescriptor, type Theme } from '@/lib/types';
import moon from '@/assets/icons/moon.svg?raw';
import sun from '@/assets/icons/sun-dim.svg?raw';
import monitor from '@/assets/icons/monitor-cog.svg?raw';
import navAvatarHead from '@/assets/icons/nav-avatar-head.svg?raw';
import navAvatarBody from '@/assets/icons/nav-avatar-body.svg?raw';
import navInbox from '@/assets/icons/nav-inbox.svg?raw';
import logIn from '@/assets/icons/log-in.svg?raw';
import { send, type AccountControls } from './client';
import { Feedback } from './feedback';
import { initials, plural } from './format';
import { Avatar, Icon, StorageNote, icons } from './ui';

const viewport = () => ({ w: document.documentElement.clientWidth || innerWidth, h: innerHeight });
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), Math.max(min, max));

/* ---------- The floating Blob button ---------- */

const BLOB = 56;
const EDGE = 8;
const DRAG_THRESHOLD = 5;

export function BlobButton({
  position,
  count,
  onOpen,
  onMove,
  buttonRef,
}: {
  position: { x: number; y: number } | null;
  count: number;
  onOpen: () => void;
  onMove: (position: { x: number; y: number }) => void;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const [vp, setVp] = useState(viewport);
  const [local, setLocal] = useState(position);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ px: number; py: number; left: number; top: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);

  useEffect(() => setLocal(position), [position]);
  useEffect(() => {
    const onResize = () => setVp(viewport());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Stored as fractions of the viewport, then kept fully on screen at any size.
  const left = clamp(local ? local.x * vp.w - BLOB / 2 : vp.w - BLOB - 20, EDGE, vp.w - BLOB - EDGE);
  const top = clamp(local ? local.y * vp.h - BLOB / 2 : vp.h - BLOB - 84, EDGE, vp.h - BLOB - EDGE);

  const place = (nextLeft: number, nextTop: number) => {
    const l = clamp(nextLeft, EDGE, vp.w - BLOB - EDGE);
    const t = clamp(nextTop, EDGE, vp.h - BLOB - EDGE);
    return { x: (l + BLOB / 2) / vp.w, y: (t + BLOB / 2) / vp.h };
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { px: event.clientX, py: event.clientY, left, top, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.px;
    const dy = event.clientY - g.py;
    // A small wobble while clicking is still a click.
    if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    g.moved = true;
    setDragging(true);
    setLocal(place(g.left + dx, g.top + dy));
  };
  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.moved) return;
    skipClick.current = true;
    setDragging(false);
    onMove(place(left, top));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = place(left + step[0]!, top + step[1]!);
    setLocal(next);
    onMove(next);
  };

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`blob ${dragging ? 'blob--dragging' : ''}`}
      style={{ left, top }}
      aria-label={count ? `Open Blob. ${count} open comment${count === 1 ? '' : 's'} on this page.` : 'Open Blob'}
      title="Blob: click to open, drag to move"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onClick={() => {
        if (skipClick.current) skipClick.current = false;
        else onOpen();
      }}
    >
      <Icon svg={icons.mascot} />
      {count > 0 && <span className="blob__count">{count}</span>}
    </button>
  );
}

/* ---------- The drawer ---------- */

export type Section = 'activity' | 'history';
const themeIcons: Record<Theme, string> = { Dark: moon, Light: sun, System: monitor };

export function Drawer({
  theme,
  account,
  tag,
  section,
  onSection,
  onClose,
  children,
}: {
  theme: Theme;
  /** Who is signed in, and how to sign in or out. Left out where the drawer is only a frame for a comment. */
  account?: AccountControls;
  tag?: Element | null;
  section: Section | null;
  onSection: (section: Section) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [feedback, setFeedback] = useState(false);
  const [themeError, setThemeError] = useState(false);
  const chooseTheme = async (value: Theme) => {
    const result = await send({ type: 'settings/set', settings: { theme: value } });
    setThemeError(!result.ok);
  };
  const profile = useRef<HTMLDetailsElement>(null);
  const who = account?.account ?? null;
  const letters = who ? initials(who.name) : undefined;
  const navigate = (next: Section) => {
    setFeedback(false);
    if (profile.current) profile.current.open = false;
    onSection(next);
  };
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    const dismissProfile = (event: MouseEvent) => {
      const menu = profile.current;
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
    };
    document.addEventListener('click', dismissProfile, true);
    return () => document.removeEventListener('click', dismissProfile, true);
  }, []);
  const rect = tag?.getBoundingClientRect();
  const tagStyle = rect ? {
    left: clamp(rect.left, 8, viewport().w - Math.min(450, viewport().w - 16) - 8),
    top: clamp(rect.bottom + 12, 8, viewport().h - Math.min(500, viewport().h - 16) - 8),
  } : undefined;
  return (
    <div ref={ref} className={tag ? 'drawer thread-tag' : 'drawer'} style={tagStyle} data-theme={theme} role="dialog" aria-label="Blob" tabIndex={-1}>
      <div className="drawer__header">
        <div className="drawer__title">
          <Icon svg={icons.mascot} />
          <span className="clip">{tag ? 'Comment' : 'Blob: Collaborative comment for webpage'}</span>
        </div>
        <button type="button" className="drawer__close" aria-label="Close Blob" data-tip-side="left" onClick={onClose}>
          <Icon svg={icons.x} />
        </button>
      </div>
      <div className="drawer__body">
        {feedback ? <Feedback onBack={() => setFeedback(false)} /> : children}
        <nav className="rail" aria-label="Blob sections">
          <button
            type="button"
            className="rail__history"
            aria-label="History"
            data-tip-side="left"
            data-tip-text="Your history"
            aria-current={section === 'history' ? 'page' : undefined}
            disabled={section === null}
            onClick={() => navigate('history')}
          >
            <Icon svg={section === 'history' ? icons.historyActive : icons.history} />
          </button>
          <div className="rail__group">
            <Icon svg={icons.mascot} className="rail__mascot" />
            <button
              type="button"
              className="rail__item"
              aria-label="Comments on this website"
              data-tip-side="left"
              aria-current={section === 'activity' ? 'page' : undefined}
              disabled={section === null}
              onClick={() => navigate('activity')}
            >
              <span>
                <Icon svg={section === 'activity' ? icons.messageActive : icons.message} />
              </span>
            </button>
            <button
              type="button"
              className="rail__item"
              aria-label="Private rooms are not available yet"
              data-tip-side="left"
              aria-disabled="true"
            >
              <span>
                <Icon svg={icons.lock} />
              </span>
            </button>
          </div>
          <details className="profile" ref={profile}>
            <summary aria-label={who ? `Profile: ${who.name}` : 'Guest profile'} data-tip-side="left" data-tip-text="Your profile"><Avatar letters={letters} /></summary>
            <div className="profile-menu">
              {/* Signing in does not move anything: comments are on this device either way. */}
              <div className="profile-id"><Avatar small letters={letters} /><div className="profile-who"><strong className="clip">{who ? who.name : 'Guest'}</strong><p>{who ? 'Signed in · comments stay on this device' : 'Stored on this device'}</p></div></div>
              <details className="profile-settings"><summary><Icon svg={icons.settings} />Settings</summary><StorageNote /></details>
              <button onClick={() => { setFeedback(true); if (profile.current) profile.current.open = false; }}>
                <Icon svg={icons.message} />Feedback
              </button>
              <div className="theme-choices" aria-label="Appearance">
                {THEMES.map(value => <button key={value} aria-pressed={theme === value}
                  onClick={() => void chooseTheme(value)}><Icon svg={themeIcons[value]} />{value}</button>)}
              </div>
              {themeError && <p className="t12 danger" role="alert">Couldn’t save appearance. Please try again.</p>}
              {who && (
                <button className="profile-account" disabled={account?.busy} onClick={() => void account?.signOut()}>
                  <Icon svg={logIn} className="icon--flip" />Sign out
                </button>
              )}
              {!who && account?.available && (
                <button className="profile-account" disabled={account.busy} onClick={() => void account.signIn()}>
                  <Icon svg={logIn} />Sign in with Google
                </button>
              )}
              {!who && account?.failed && <p className="t12 danger" role="alert">Couldn’t sign in. Try again.</p>}
            </div>
          </details>
        </nav>
      </div>
    </div>
  );
}

/* ---------- Choosing an element on the page ---------- */

/** The page element under a point, ignoring Blob's own UI and the page background. */
function pageElementAt(x: number, y: number): Element | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.localName === OVERLAY_TAG) continue;
    if (el === document.documentElement || el === document.body) return null;
    return el;
  }
  return null;
}

const SCROLLS = new Set(['auto', 'scroll', 'overlay']);

/**
 * Scrolls whichever scrolling panel of the page lies under a point, as the
 * wheel would if Blob's layer were not in the way. Returns false when there is
 * none, which leaves the browser to scroll the page itself.
 */
function scrollPanelUnder(x: number, y: number, dx: number, dy: number): boolean {
  let el: Element | null = document.elementsFromPoint(x, y).find((found) => found.localName !== OVERLAY_TAG) ?? null;
  for (; el && el !== document.documentElement && el !== document.scrollingElement; el = el.parentElement) {
    const style = getComputedStyle(el);
    const left = SCROLLS.has(style.overflowX) && el.scrollWidth > el.clientWidth ? dx : 0;
    const top = SCROLLS.has(style.overflowY) && el.scrollHeight > el.clientHeight ? dy : 0;
    if (!left && !top) continue;
    const before = [el.scrollLeft, el.scrollTop];
    el.scrollBy({ left, top, behavior: 'instant' });
    // Already at its end: carry on to whatever contains it, as the browser does.
    if (el.scrollLeft !== before[0] || el.scrollTop !== before[1]) return true;
  }
  return false;
}

interface Drag {
  box: Box;
  elements: Element[];
  /** The box holds more elements than one comment can be pinned to. */
  more: boolean;
}

const boxBetween = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
});

/**
 * Choosing where a comment goes. A click chooses the element under the
 * pointer. Pressing and dragging draws a box, and every element wholly inside
 * it is chosen together.
 */
export function Picker({
  hint,
  onPick,
}: {
  hint: string;
  /** The elements chosen, in page order. `point` is where a single one was clicked. */
  onPick: (elements: Element[], point?: { x: number; y: number }) => void;
}) {
  const [box, setBox] = useState<DOMRect | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const catcher = useRef<HTMLDivElement>(null);
  /** Where the button went down, until it comes up again. */
  const press = useRef<{ x: number; y: number } | null>(null);
  /** The drag in progress, for listeners that outlive a render. */
  const dragging = useRef(false);
  /** The click that follows a drag is part of the drag, not a choice. */
  const skipClick = useRef(false);
  const finish = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(finish.current), []);

  const dragTo = (to: { x: number; y: number }) => {
    if (!press.current) return;
    const area = boxBetween(press.current, to);
    setDrag({ box: area, ...elementsInBox(area) });
  };

  const stopDrag = () => {
    press.current = null;
    dragging.current = false;
    setDrag(null);
  };

  // The layer covers the page, so the wheel never reaches a panel that scrolls
  // on its own (common in web apps). Pass it on. The page itself needs no help:
  // the browser scrolls it from anywhere.
  useEffect(() => {
    const layer = catcher.current;
    if (!layer) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // pinch or Ctrl+wheel zoom
      const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1;
      // Shift turns a vertical wheel into sideways scrolling.
      const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
      if (scrollPanelUnder(event.clientX, event.clientY, dx * unit, dy * unit)) event.preventDefault();
    };
    layer.addEventListener('wheel', onWheel, { passive: false });
    return () => layer.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const refresh = () => {
      const p = pointer.current;
      // The page moved under a box being drawn: what is inside it has changed.
      if (dragging.current && p) dragTo(p);
      else setBox(p ? (pageElementAt(p.x, p.y)?.getBoundingClientRect() ?? null) : null);
    };
    // Keyboard route: Tab to something on the page, then press Enter.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused.localName === OVERLAY_TAG) return;
      event.preventDefault();
      event.stopPropagation();
      onPick([focused]);
    };
    const onFocus = () => {
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused.localName !== OVERLAY_TAG) {
        pointer.current = null;
        setBox(focused.getBoundingClientRect());
      }
    };
    window.addEventListener('scroll', refresh, { capture: true, passive: true });
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('scroll', refresh, { capture: true });
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
    };
  }, [onPick]);

  const hintBox = drag ? drag.box : box;
  const hintTop = hintBox ? (hintBox.top > 52 ? hintBox.top - 44 : hintBox.bottom + 8) : 0;
  const count = drag?.elements.length ?? 0;
  const dragHint = !drag
    ? ''
    : drag.more
      ? `${count} selected, the most allowed`
      : count === 0
        ? 'Drag over the elements to select'
        : `${plural(count, 'element')} selected`;

  return (
    <>
      {/* Sits over the whole page and takes every click, so nothing on the page is activated. */}
      <div
        ref={catcher}
        className="catcher"
        // Pressing here must not start a text selection on the page or move its focus.
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          skipClick.current = false;
          // A drag needs a pointer that can hover; a finger scrolls the page instead.
          if (event.button !== 0 || event.pointerType === 'touch') return;
          press.current = { x: event.clientX, y: event.clientY };
          // Keeps the drag coming here even when it passes over Blob's own controls.
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const at = { x: event.clientX, y: event.clientY };
          pointer.current = at;
          const from = press.current;
          if (from && (dragging.current || Math.hypot(at.x - from.x, at.y - from.y) >= DRAG_THRESHOLD)) {
            dragging.current = true;
            setBox(null);
            dragTo(at);
            return;
          }
          setBox(pageElementAt(at.x, at.y)?.getBoundingClientRect() ?? null);
        }}
        onPointerUp={(event) => {
          if (!dragging.current || !press.current) {
            press.current = null;
            return;
          }
          const { elements } = elementsInBox(boxBetween(press.current, { x: event.clientX, y: event.clientY }));
          stopDrag();
          skipClick.current = true;
          // Wait until the browser has finished with this press before the layer
          // goes away, so that no part of it lands on the page underneath.
          if (elements.length) finish.current = setTimeout(() => onPick(elements), 0);
          // A box that held nothing: back to pointing at what is under the pointer.
          else setBox(pageElementAt(event.clientX, event.clientY)?.getBoundingClientRect() ?? null);
        }}
        onPointerCancel={stopDrag}
        onPointerLeave={() => {
          if (press.current) return;
          pointer.current = null;
          setBox(null);
        }}
        onClick={(event) => {
          if (skipClick.current) {
            skipClick.current = false;
            return;
          }
          const element = pageElementAt(event.clientX, event.clientY);
          if (element) onPick([element], { x: event.clientX, y: event.clientY });
        }}
      />
      {drag && (
        <>
          {drag.elements.map((element, index) => (
            <Outline key={index} element={element} />
          ))}
          <div
            className="marquee"
            style={{ left: drag.box.left, top: drag.box.top, width: drag.box.right - drag.box.left, height: drag.box.bottom - drag.box.top }}
          />
          <div className="hint" style={{ left: clamp(drag.box.left, 8, viewport().w - 240), top: hintTop }}>
            {dragHint}
          </div>
        </>
      )}
      {box && !drag && (
        <>
          <div className="outline" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
          <div className="hint" style={{ left: clamp(box.left, 8, viewport().w - 240), top: hintTop }}>
            {hint}
          </div>
        </>
      )}
    </>
  );
}

/** The pill at the bottom of the page: a short status and one or two actions. */
export function Bar({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="bar" role="status">
      <span className="accent medium clip">{children}</span>
      <span className="row" style={{ flexWrap: 'nowrap' }}>
        {actions}
      </span>
    </div>
  );
}

/**
 * Guest navigation while choosing a comment location (Figma "Bottom navigation").
 * Collapsed, it shows icons only, and a pill naming whatever is pointed at or
 * focused appears just under the bar. Expanded, the names are written out.
 *
 * What it is given, for whoever shapes how it looks:
 * - `account.account`: who is signed in (`{ name }`), or null for a guest.
 * - `account.available`: false where this copy of Blob cannot sign in; the
 *   Sign in control is then switched off, as before.
 * - `account.signIn()`: opens Google's window. `account.busy` is true
 *   meanwhile; `account.failed` is true after an attempt that did not work
 *   (closing Google's window does not count).
 * - `resolvedCount`: resolved conversations saved on this device, a real number.
 * There is no Inbox yet (it is outside Milestone 2), so there is no Inbox count
 * to give, and none must be shown.
 */
export function GuestNav({
  onExit,
  onResolved,
  account,
  resolvedCount,
}: {
  onExit: () => void;
  onResolved: () => void;
  account: AccountControls;
  resolvedCount: number;
}) {
  const who = account.account;
  const [expanded, setExpanded] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const avatar = useRef<HTMLButtonElement>(null);
  // The first label waits a moment, so the bar does not light up when the
  // pointer merely crosses it. Once one has shown, the rest are immediate.
  const [warm, setWarm] = useState(false);
  const warming = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(warming.current), []);
  const warmUp = () => {
    clearTimeout(warming.current);
    warming.current = setTimeout(() => setWarm(true), 300);
  };
  const coolDown = () => {
    clearTimeout(warming.current);
    setWarm(false);
  };
  // The pill repeats what the item's label already says, so it is hidden from screen readers.
  const tip = (label: string) =>
    !expanded && (
      <span className="nav-tip" aria-hidden="true">
        {label}
      </span>
    );
  return (
    <nav
      className={`bar guest-nav ${expanded ? 'guest-nav--expanded' : ''} ${warm ? 'guest-nav--warm' : ''}`}
      data-profile-open={profileOpen || undefined}
      aria-label="Comment tools"
      onPointerEnter={warmUp}
      onPointerLeave={coolDown}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setProfileOpen(false);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !profileOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setProfileOpen(false);
        avatar.current?.focus();
      }}
    >
      <Icon svg={icons.mascot} className="nav-mascot" />
      <span className="nav-current nav-item" aria-label="Comment" aria-current="true">
        <Icon svg={icons.commentMode} />
        {expanded && 'Comment'}
        {tip('Comment')}
      </span>
      <button className="nav-item nav-secondary" disabled aria-label={who ? 'Inbox is not available yet' : 'Inbox unavailable for guests'}>
        <Icon svg={navInbox} />
        {expanded && 'Inbox'}
        {tip(who ? 'Inbox is not available yet' : 'Inbox unavailable for guests')}
      </button>
      <button className="nav-item nav-secondary" aria-label={who ? `Resolved conversations (${resolvedCount})` : 'Resolved conversations'} onClick={onResolved}>
        <Icon svg={icons.resolved} />
        {expanded && 'Resolved'}
        {/* The signed-in design shows how many; the guest design does not. */}
        {expanded && who && <span className="nav-count" aria-hidden="true">{resolvedCount}</span>}
        {tip('Resolved')}
      </button>
      <span className="nav-divider" aria-hidden="true" />
      <span className="nav-profile">
        {who ? (
          // Signed in: their initials. Nothing opens from here yet; signing out is in the drawer's profile menu.
          <span className="nav-item nav-avatar nav-avatar--account" role="img" aria-label={`Signed in as ${who.name}`} tabIndex={0}>
            <span className="nav-initials" aria-hidden="true">{initials(who.name)}</span>
            {tip(who.name)}
          </span>
        ) : (
          <>
            <button ref={avatar} type="button" className="nav-item nav-avatar" aria-label="Guest profile"
              aria-expanded={profileOpen} onClick={() => setProfileOpen(!profileOpen)}>
              <span className="nav-portrait" aria-hidden="true">
                <Icon svg={navAvatarHead} />
                <Icon svg={navAvatarBody} />
              </span>
              {!profileOpen && tip('Guest')}
            </button>
            {profileOpen && (
              <button type="button" className="nav-sign-in" disabled={!account.available || account.busy} onClick={() => void account.signIn()}>
                Sign in
              </button>
            )}
          </>
        )}
        {!who && account.failed && <span className="nav-note" role="alert">Couldn’t sign in. Try again.</span>}
      </span>
      <button className="nav-exit" onClick={onExit}>
        Exit
      </button>
      <button className="nav-item nav-expand" aria-expanded={expanded} aria-label={expanded ? 'Collapse tools' : 'Expand tools'} onClick={() => {
        setProfileOpen(false);
        setExpanded(!expanded);
      }}>
        <Icon svg={icons.chevron} />
        {tip('Expand')}
      </button>
    </nav>
  );
}

/** A ring around an element on the page. */
export function Outline({ element, pulse }: { element: Element; pulse?: boolean }) {
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return <div className={`outline ${pulse ? 'outline--pulse' : ''}`} style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} />;
}

/* ---------- Writing a new comment ---------- */

export type SavePhase = 'idle' | 'saving' | 'failed';

export function Composer({
  element,
  anchor,
  pageLabel,
  text,
  onText,
  phase,
  onSubmit,
  onClose,
}: {
  element: Element;
  anchor: AnchorDescriptor;
  pageLabel: string;
  text: string;
  onText: (text: string) => void;
  phase: SavePhase;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [height, setHeight] = useState(260);
  const [empty, setEmpty] = useState(false);

  useEffect(() => input.current?.focus(), []);
  useLayoutEffect(() => {
    if (ref.current) setHeight(ref.current.offsetHeight);
  });

  // Below the element if there is room, otherwise above, always on screen.
  const rect = element.getBoundingClientRect();
  const vp = viewport();
  const width = Math.min(450, vp.w - 16);
  const left = clamp(rect.left, 8, vp.w - width - 8);
  const below = rect.bottom + 12;
  const top = below + height <= vp.h - 8 ? below : clamp(rect.top - height - 12, 8, vp.h - height - 8);

  const submit = () => {
    if (!text.trim()) {
      setEmpty(true);
      input.current?.focus();
      return;
    }
    onSubmit();
  };

  const status = empty
    ? 'Write a comment first.'
    : phase === 'saving'
      ? 'Saving…'
      : phase === 'failed'
        ? 'Couldn’t save. Draft kept here.'
        : text.trim()
          ? 'Draft kept in this browser'
          : 'Stored on this device';

  return (
    <div ref={ref} className="composer" style={{ left, top }} role="dialog" aria-label="New comment">
      <div className="composer__header spread">
        <p className="medium">New comment</p>
        <button type="button" className="icon-btn" aria-label="Close new comment" onClick={onClose}>
          <Icon svg={icons.x} />
        </button>
      </div>
      <p className="composer__target clip" title={pageLabel}>Pinned to “{anchor.label}”</p>
      <div className="composer__entry">
        <span title="Only you · Guest"><Avatar small /><span className="sr-only">Only you · Guest</span></span>
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={5000}
          placeholder="Add a comment"
          aria-label="Comment"
          aria-invalid={empty}
          onChange={(event) => {
            setEmpty(false);
            onText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className="send-arrow" onClick={submit} disabled={phase === 'saving'}
          aria-label={phase === 'failed' ? 'Try again' : 'Post comment'}><Icon svg={icons.sendArrow} /></button>
      </div>
      <p className={empty || phase !== 'idle' || text.trim() ? 'composer__status t12' : 'sr-only'} role="status">{status}</p>
    </div>
  );
}

/* ---------- Pins ---------- */

export function Pin({
  x,
  y,
  number,
  label,
  active,
  onOpen,
}: {
  x: number;
  y: number;
  number: number;
  label: string;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={`pin ${active ? 'pin--active' : ''}`}
      style={{ left: x, top: y }}
      aria-label={`Comment ${number} on ${label}. Open conversation.`}
      onClick={onOpen}
    >
      {number}
    </button>
  );
}
