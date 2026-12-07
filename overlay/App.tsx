import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeElement } from '@/lib/anchor';
import { newId } from '@/lib/messages';
import { siteEnabled, type PageInfo } from '@/lib/page';
import { groupLabel, type AnchorDescriptor } from '@/lib/types';
import { send, useAccount, useDraft, useStored, type Stored } from './client';
import { Bar, Drawer, GuestNav, Outline, Picker, Pin, type SavePhase, type Section } from './components';
import { useAnchors, useEscape, usePage } from './hooks';
import { FeedbackDraftProvider } from './feedback';
import { threadLabel } from './format';
import { EdgeTab, sideOf } from './launcher';
import { Leaving } from './presence';
import { useSharing } from './sharing';
import { NewCommentTag, ThreadTag } from './tag';
import { Button, Notice } from './ui';
import { Activity, History, ThreadView, Welcome } from './views';
import type { HistoryTab } from './history-filter';

type View =
  | { name: 'activity' }
  | { name: 'history'; tab: HistoryTab }
  | { name: 'thread'; threadId: string; from: 'activity' | HistoryTab };

type Mode = { kind: 'idle' } | { kind: 'select' } | { kind: 'reattach'; threadId: string };

interface Props {
  /** The custom element Blob's UI lives in. */
  host: HTMLElement;
  /** Receives "open" when the toolbar popup asks for the drawer. */
  commands: EventTarget;
  /** Removes Blob from this page completely. */
  onUnmount: () => void;
}

export function App({ host, commands, onUnmount }: Props) {
  const stored = useStored();
  const page = usePage();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ name: 'activity' });

  useEffect(() => {
    const onOpen = () => setOpen(true);
    commands.addEventListener('open', onOpen);
    return () => commands.removeEventListener('open', onOpen);
  }, [commands]);

  // If lasting access to this website is taken away, leave the page at once.
  // Saved comments are untouched; only the on-page UI goes.
  const enabled = page ? siteEnabled(stored.sites, page.origin) : false;
  const wasEnabled = useRef(false);
  useEffect(() => {
    if (!stored.loaded) return;
    const lostAccess = wasEnabled.current && !enabled;
    wasEnabled.current = enabled;
    if (!lostAccess) return;
    // Not from inside React's own update: let this one finish, then leave.
    const timer = setTimeout(onUnmount, 0);
    return () => clearTimeout(timer);
  }, [enabled, stored.loaded, onUnmount]);

  if (!page) return null;
  // Keyed by page: moving to another page (including inside a single-page app)
  // starts this layer afresh, so no pin, composer or selection is carried over.
  return (
    <FeedbackDraftProvider>
      <PageLayer key={page.key} host={host} stored={stored} page={page} open={open} setOpen={setOpen} view={view} setView={setView} />
    </FeedbackDraftProvider>
  );
}

interface ComposerState {
  threadId: string;
  messageId: string;
  anchor: AnchorDescriptor;
  element: Element;
  /** The other elements, when a box was dragged over several, and their descriptions. */
  more: AnchorDescriptor[];
  others: Element[];
}

function PageLayer({
  host,
  stored,
  page,
  open,
  setOpen,
  view,
  setView,
}: {
  host: HTMLElement;
  stored: Stored;
  page: PageInfo;
  open: boolean;
  setOpen: (open: boolean) => void;
  view: View;
  setView: (view: View) => void;
}) {
  const { data, settings, drafts, loaded } = stored;
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [phase, setPhase] = useState<SavePhase>('idle');
  const [pending, setPending] = useState<{ threadId: string; anchor: AnchorDescriptor; element: Element; more: AnchorDescriptor[]; others: Element[]; failed?: boolean } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tagId, setTagId] = useState<string | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const [draft, setDraft] = useDraft(`new:${page.key}`, drafts, loaded);
  const blobRef = useRef<HTMLButtonElement>(null);
  const account = useAccount(stored.account);
  // The share panel's link to the background, for whichever conversation the drawer has open.
  const sharing = useSharing(view.name === 'thread' ? data.threads[view.threadId] : undefined, stored.account, account, open);

  // Sorted by pin number. Chrome's storage does not keep the order things were
  // saved in, so without this the pins' keyboard order would be arbitrary.
  const pageThreads = useMemo(
    () =>
      Object.values(data.threads)
        .filter((thread) => thread.pageKey === page.key)
        .sort((a, b) => a.number - b.number),
    [data, page.key],
  );
  const located = useAnchors(pageThreads);
  const openCount = pageThreads.filter((thread) => thread.status === 'open').length;
  // Every resolved conversation on this device: what the Resolved view lists.
  const resolvedCount = useMemo(() => Object.values(data.threads).filter((thread) => thread.status === 'resolved').length, [data]);

  // Closing the drawer hands keyboard focus back to the tab. The tab only exists
  // once the drawer has closed, so this waits for that rather than guessing how
  // many frames it takes.
  const returnFocus = useRef(false);
  const closeDrawer = useCallback(() => {
    returnFocus.current = true;
    setOpen(false);
  }, [setOpen]);
  useEffect(() => {
    if (open || !returnFocus.current) return;
    returnFocus.current = false;
    blobRef.current?.focus();
  }, [open]);

  /** Opens the comment tag next to a pin, on the page itself. */
  const openTag = (threadId: string) => {
    setOpen(false);
    setComposer(null);
    setSaved(null);
    setSpot(null);
    setTagId(threadId);
  };

  /** Opens a conversation in the drawer. */
  const openThread = (threadId: string, from: 'activity' | HistoryTab = 'activity') => {
    setTagId(null);
    setView({ name: 'thread', threadId, from });
    setSaved(null);
    setSpot(null);
    setOpen(true);
  };

  // Temporary messages clear themselves.
  useEffect(() => {
    if (!saved && !spot) return;
    const timer = setTimeout(() => {
      setSaved(null);
      setSpot(null);
    }, 8000);
    return () => clearTimeout(timer);
  }, [saved, spot]);

  const startSelecting = () => {
    setOpen(false);
    setComposer(null);
    setTagId(null);
    setSaved(null);
    setSpot(null);
    setMode({ kind: 'select' });
  };

  const onPick = useCallback(
    (elements: Element[], point?: { x: number; y: number }) => {
      const [element, ...others] = elements;
      if (!element) return;
      // One element keeps the spot that was clicked. Several were chosen with a
      // box, so the pin goes on the corner of the first.
      const anchor = describeElement(element, others.length ? undefined : point);
      const more = others.map((other) => describeElement(other));
      if (mode.kind === 'reattach') {
        setPending({ threadId: mode.threadId, anchor, element, more, others });
      } else {
        // Ids are made once, here. Retrying a failed save reuses them, so the
        // same comment can never be stored twice.
        setComposer({ threadId: newId(), messageId: newId(), anchor, element, more, others });
        setTagId(null);
        setPhase('idle');
      }
      setMode({ kind: 'idle' });
    },
    [mode],
  );

  const saveComment = async () => {
    if (!composer || phase === 'saving') return;
    setPhase('saving');
    const result = await send({
      type: 'thread/create',
      id: composer.threadId,
      messageId: composer.messageId,
      href: location.href,
      title: document.title,
      anchor: composer.anchor,
      ...(composer.more.length ? { more: composer.more } : {}),
      body: draft,
    });
    if (result.ok) {
      // The card stays where it is and now shows the saved comment.
      setComposer(null);
      setPhase('idle');
      setDraft('');
      setSaved(composer.threadId);
      setTagId(composer.threadId);
    } else {
      setPhase('failed');
    }
  };

  const saveLocation = async () => {
    if (!pending) return;
    const result = await send({
      type: 'thread/reattach',
      threadId: pending.threadId,
      anchor: pending.anchor,
      ...(pending.more.length ? { more: pending.more } : {}),
    });
    if (result.ok) {
      setPending(null);
      openThread(pending.threadId, view.name === 'thread' ? view.from : 'activity');
    } else {
      setPending({ ...pending, failed: true });
    }
  };

  const cancelReattach = () => {
    const threadId = mode.kind === 'reattach' ? mode.threadId : pending?.threadId;
    setMode({ kind: 'idle' });
    setPending(null);
    if (threadId) setOpen(true);
  };

  useEscape(mode.kind !== 'idle' || !!pending || !!composer || !!tagId || open, (inBlob) => {
    if (mode.kind === 'select') setMode({ kind: 'idle' });
    else if (mode.kind === 'reattach' || pending) cancelReattach();
    else if (composer) setComposer(null);
    else if (tagId && !open) setTagId(null);
    // With only the drawer open, leave Escape to the page unless focus is in Blob.
    else if (open && inBlob) closeDrawer();
    else return false;
    return true;
  }, host);

  const showOnPage = (threadId: string) => {
    const element = located[threadId]?.element;
    if (!element) return;
    setOpen(false);
    element.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setSpot(threadId);
  };

  /* ----- What the drawer shows ----- */

  const thread = view.name === 'thread' ? data.threads[view.threadId] : undefined;
  const section: Section | null = !settings.onboarded
    ? null
    : view.name === 'history' || (view.name === 'thread' && thread && view.from !== 'activity')
      ? 'history'
      : 'activity';

  let content;
  if (stored.problem) {
    content = (
      <div className="pane">
        <Notice error title="Blob can’t read its saved comments">
          {stored.problem} Nothing has been deleted. Updating Blob to the latest version usually fixes this.
        </Notice>
      </div>
    );
  } else if (!loaded) {
    content = <div className="pane" aria-busy="true" />;
  } else if (!settings.onboarded) {
    content = <Welcome account={account} onContinue={() => void send({ type: 'settings/set', settings: { onboarded: true } })} />;
  } else if (view.name === 'thread' && thread) {
    const from = view.from;
    const returnToList = () => setView(from === 'activity' ? { name: 'activity' } : { name: 'history', tab: from });
    content = (
      <ThreadView
        key={thread.id}
        account={account}
        shareRecord={sharing.record}
        shareActions={sharing.actions}
        thread={thread}
        data={data}
        page={page}
        located={located[thread.id]}
        drafts={drafts}
        loaded={loaded}
        backLabel={from === 'activity' ? 'Back to activity' : from === 'resolved' ? 'Back to Resolved' : 'Back to History'}
        onBack={returnToList}
        onShow={() => showOnPage(thread.id)}
        onReattach={() => {
          setOpen(false);
          setMode({ kind: 'reattach', threadId: thread.id });
        }}
        onDeleted={returnToList}
      />
    );
  } else if (view.name === 'history') {
    content = (
      <History
        data={data}
        page={page}
        tab={view.tab}
        onBack={() => setView({ name: 'activity' })}
        onTab={(tab) => setView({ name: 'history', tab })}
        onOpen={(id) => openThread(id, view.tab)}
        onAdd={startSelecting}
        onReopen={async (id) => (await send({ type: 'thread/status', threadId: id, status: 'open' })).ok}
      />
    );
  } else {
    content = (
      <Activity
        data={data}
        page={page}
        located={located}
        onAdd={startSelecting}
        onOpen={(id) => openThread(id, 'activity')}
        onResolved={() => setView({ name: 'history', tab: 'resolved' })}
      />
    );
  }

  const spotElements = spot ? (located[spot]?.elements ?? []) : [];
  // The tag shows an open conversation on this page whose element can be found.
  const tagThread = tagId && !open && mode.kind === 'idle' && !composer && !pending ? data.threads[tagId] : undefined;
  const tagElement = tagThread?.status === 'open' ? located[tagThread.id]?.element : undefined;
  const savedThread = saved ? data.threads[saved] : undefined;
  // A comment pinned to several elements shows all of them while it is open,
  // on its card or in the drawer. One pinned to a single element shows its pin alone.
  const shownThread = tagElement ? tagThread : open && view.name === 'thread' ? data.threads[view.threadId] : undefined;
  const shownPlace = shownThread?.status === 'open' && !spot ? located[shownThread.id] : undefined;
  const shownElements = shownPlace && shownPlace.total > 1 ? shownPlace.elements : [];

  return (
    <div className="root" data-side={sideOf(settings.blobPosition)}>
      {mode.kind !== 'idle' && (
        <Picker hint={mode.kind === 'reattach' ? 'Click to move the comment here' : 'Click to pin your comment here'} onPick={onPick} />
      )}

      {pageThreads.map((t) => {
        const place = located[t.id];
        if (t.status !== 'open' || place?.status !== 'found' || !place.position?.visible) return null;
        return (
          <Pin
            key={t.id}
            x={place.position.x}
            y={place.position.y}
            number={t.number}
            label={threadLabel(t)}
            active={spot === t.id || tagThread?.id === t.id || (open && view.name === 'thread' && view.threadId === t.id)}
            onOpen={() => openTag(t.id)}
          />
        );
      })}

      {composer && [composer.element, ...composer.others].map((element, index) => <Outline key={index} element={element} />)}
      {pending && [pending.element, ...pending.others].map((element, index) => <Outline key={index} element={element} />)}
      {spotElements.map((element, index) => <Outline key={index} element={element} pulse />)}
      {shownElements.map((element, index) => <Outline key={index} element={element} />)}

      {mode.kind === 'select' && (
        <GuestNav account={account} resolvedCount={resolvedCount} onExit={() => setMode({ kind: 'idle' })} onResolved={() => {
          setMode({ kind: 'idle' });
          setView({ name: 'history', tab: 'resolved' });
          setOpen(true);
        }} />
      )}
      {mode.kind === 'reattach' && (
        <Bar actions={<Button variant="text" onClick={cancelReattach}>Cancel</Button>}>Choose a new location for this comment</Bar>
      )}
      {pending && (
        <Bar
          actions={
            <>
              <Button variant="text" onClick={cancelReattach}>
                Cancel
              </Button>
              <Button onClick={() => void saveLocation()}>{pending.failed ? 'Try again' : 'Save location'}</Button>
            </>
          }
        >
          {pending.failed ? 'Couldn’t save the new location.' : `Move this comment to ${groupLabel([pending.anchor, ...pending.more])}?`}
        </Bar>
      )}
      {/* One slot for the comment card, whichever kind it is, so that it fades out
          when closed but a saved comment replaces its composer without a gap. */}
      <Leaving ms={120}>
        {composer ? (
          <NewCommentTag
            element={composer.element}
            label={groupLabel([composer.anchor, ...composer.more])}
            text={draft}
            onText={setDraft}
            phase={phase}
            onSubmit={() => void saveComment()}
            onClose={() => setComposer(null)}
          />
        ) : (
          tagThread &&
          tagElement && (
            <ThreadTag key={tagThread.id} element={tagElement} thread={tagThread} drafts={drafts} loaded={loaded} onClose={() => setTagId(null)} />
          )
        )}
      </Leaving>

      {mode.kind === 'idle' && !pending && !composer && !open && !tagElement && savedThread && (
        <Bar actions={<Button variant="text" onClick={() => openThread(savedThread.id)}>Open conversation</Button>}>
          Guest · Saved on this device
        </Bar>
      )}
      {mode.kind === 'idle' && !pending && !composer && !open && !tagElement && spot && data.threads[spot] && (
        <Bar actions={<Button variant="text" onClick={() => openThread(spot)}>Open conversation</Button>}>
          {threadLabel(data.threads[spot]!)}
        </Bar>
      )}

      {/* The drawer fades back towards its edge while the tab returns. */}
      <Leaving ms={160}>
        {open && (
          <Drawer
            theme={settings.theme}
            account={account}
            section={section}
            onSection={(next) => setView(next === 'history' ? { name: 'history', tab: 'all' } : { name: 'activity' })}
            onClose={closeDrawer}
          >
            {content}
          </Drawer>
        )}
      </Leaving>
      {!open && (
        <EdgeTab
          buttonRef={blobRef}
          position={settings.blobPosition}
          count={openCount}
          onOpen={() => {
            setMode({ kind: 'idle' });
            setTagId(null);
            setOpen(true);
          }}
          onMove={(blobPosition) => void send({ type: 'settings/set', settings: { blobPosition } })}
        />
      )}
    </div>
  );
}
