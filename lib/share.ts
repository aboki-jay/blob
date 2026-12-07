/**
 * Sharing a conversation.
 *
 * A conversation leaves the device only here, and only when its owner presses
 * "Share and copy link". What is sent is what the share panel lists: the
 * owner's comments and replies, the page's sanitised address and title, and
 * the description of the element the pin is on. Reactions, drafts and
 * everything else stay behind. Signing in, opening the panel or refreshing
 * uploads nothing.
 *
 * Never a second share by accident. Before the upload is sent, the intention
 * is written to storage with the id the share will have. If the answer is then
 * lost (a dropped connection, the browser closing), the next attempt, or the
 * next time the drawer opens, first asks the server whether that id exists and
 * carries on from the truth. A result is reported as "rejected" only when it
 * is known that nothing was uploaded; anything else unknown is "uncertain".
 *
 * The session's secret is read here, in the background, and goes nowhere else.
 * No browser APIs: `entrypoints/background.ts` supplies the real ones.
 */

import { cleanBody, isId, isRecord } from './input';
import { BlobError, type BlobStore, type Session } from './storage/store';
import { anchorsOf, groupLabel, type Message, type ShareExpiry, type Thread, type ThreadShare } from './types';

/** The four choices under "Link expires", as the share panel names them. */
export type ExpiryDays = null | 7 | 14 | 30;
const EXPIRY: Record<string, ShareExpiry> = { null: 'never', 7: '7d', 14: '14d', 30: '30d' };

export interface ShareDeps {
  store: BlobStore;
  /** The sharing server, or '' where this copy of Blob has none. */
  apiUrl: string;
  fetch(url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ status: number; json(): Promise<unknown> }>;
  now(): number;
  /** A fresh id for a share. Made once per attempt and reused when that attempt is retried. */
  newId(): string;
}

export interface ShareService {
  /** Shares the conversation and returns its link, or 'rejected' when it is certain nothing was uploaded. Throws 'uncertain' otherwise. */
  create(threadId: string, days: ExpiryDays, includeOthers: boolean): Promise<{ url: string; expiresAt: number | null } | 'rejected'>;
  /** Ends sharing: the link dies and the server's copy is deleted. The conversation on this device is kept. */
  stop(threadId: string): Promise<void>;
  /** Brings this device's picture of a conversation's sharing up to date. Uploads nothing. */
  refresh(threadId: string): Promise<void>;
}

type Reply = { status: number; body: unknown } | null;
const codeOf = (url: string) => url.split('/t/')[1] ?? '';
/**
 * How long after an upload was started the server's "no such share" is not yet
 * taken as final. A request is given up on after 20 seconds; one that had
 * already left could still land a moment later.
 */
const SETTLE_MS = 30_000;
const NAME_MAX = 60;

/** Other people's replies kept with a conversation: the ones a share panel counts. */
export const othersIn = (thread: Thread) => thread.messages.filter((message) => message.author).length;
/** The ids of the messages other people wrote. */
const theirIds = (thread: Thread) => thread.messages.filter((message) => message.author).map((message) => message.id);
/** The owner's own replies: every message after the first that nobody else wrote. */
export const ownRepliesIn = (thread: Thread) => thread.messages.slice(1).filter((message) => !message.author).length;

/** Where a conversation stands with sharing, as the share panel shows it. */
export type ShareView =
  | { kind: 'local' }
  | { kind: 'ended'; otherReplies: number }
  | { kind: 'active'; url: string; expiresAt: number | null; otherReplies: number };

/**
 * What the share panel should show for a conversation, for the person signed
 * in (`ref` is their account's reference; undefined for a guest). `theirs`
 * is true when someone else signed in on this device is sharing it: this
 * person is shown none of its controls and cannot share over it.
 */
export function shareViewFor(thread: Thread, ref: string | undefined, now: number): { view: ShareView; theirs: boolean } {
  const share = thread.share;
  if (!share) return { view: { kind: 'local' }, theirs: false };
  // Without knowing who is signed in, nobody is shown a link or a way to stop it.
  if (!ref || share.owner !== ref) return { view: { kind: 'local' }, theirs: share.state !== 'ended' };
  // Once sharing has ended: every reply from someone else that is kept here, which is what Share again can offer to include.
  const otherReplies = othersIn(thread);
  if (share.state === 'active') {
    // Past its deadline the link is dead, whether or not the server has been asked yet.
    if (share.expiresAt !== null && share.expiresAt <= now) return { view: { kind: 'ended', otherReplies }, theirs: false };
    // While shared: only the replies that are in this link, which is what stopping it would delete.
    const inLink = new Set(share.others ?? []);
    const count = thread.messages.filter((message) => message.author && inLink.has(message.id)).length;
    return { view: { kind: 'active', url: share.url, expiresAt: share.expiresAt, otherReplies: count }, theirs: false };
  }
  if (share.state === 'ended' || share.afterEnded) return { view: { kind: 'ended', otherReplies }, theirs: false };
  // An attempt whose outcome is not known yet. Pressing Share finds out before doing anything.
  return { view: { kind: 'local' }, theirs: false };
}

export function createShareService(deps: ShareDeps): ShareService {
  const available = Boolean(deps.apiUrl);
  const inFlight = new Map<string, Promise<{ url: string; expiresAt: number | null } | 'rejected'>>();
  const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

  /** One request to the sharing server. Null when it could not be reached or did not answer with JSON. */
  async function call(session: Session, method: string, path: string, body?: unknown): Promise<Reply> {
    try {
      const headers: Record<string, string> = { authorization: `Bearer ${session.token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await deps.fetch(`${deps.apiUrl}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: timeout(20_000) });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    }
  }

  /** Who is signed in, with the reference that says whose a share is. */
  async function signedIn(): Promise<Session & { ref: string }> {
    if (!available) throw new BlobError('unavailable');
    const session = await deps.store.readSession();
    if (!session || session.expiresAt <= deps.now()) throw new BlobError('forbidden', 'Sign in to share.');
    // An older server does not say which account this is. Without that, shares cannot be kept apart.
    if (!session.ref) throw new BlobError('unavailable');
    return session as Session & { ref: string };
  }

  /** The server no longer knows this session: forget it here too. */
  const sessionEnded = () => deps.store.setSession(null).catch(() => undefined);

  /** The shares this account has right now, by id. Throws 'uncertain' if the server cannot say. */
  async function mine(session: Session): Promise<Map<string, { url: string; expiresAt: number | null; createdAt: number }>> {
    const reply = await call(session, 'GET', '/shares');
    if (reply?.status === 401) await sessionEnded();
    if (reply?.status !== 200 || !isRecord(reply.body) || !Array.isArray(reply.body.shares)) throw new BlobError('uncertain');
    const found = new Map<string, { url: string; expiresAt: number | null; createdAt: number }>();
    for (const share of reply.body.shares) {
      const parsed = parseSummary(share);
      if (parsed) found.set(parsed.id, parsed);
    }
    return found;
  }

  /** What is uploaded: the owner's words, plus other people's only when asked for. */
  async function uploadFor(thread: Thread, id: string, expires: ShareExpiry, includeOthers: boolean): Promise<unknown> {
    const page = await deps.store.readPage(thread.pageKey);
    const sent = thread.messages.filter((message) => includeOthers || !message.author);
    const ids = new Set(sent.map((message) => message.id));
    return {
      id,
      // Already sanitised when the comment was made; the server sanitises it again.
      page: { url: page?.url ?? thread.pageKey, title: page?.title ?? '' },
      // A comment pinned to several elements sends the first one's description
      // only, under a name that says there are more.
      anchor: { ...thread.anchor, label: groupLabel(anchorsOf(thread)) },
      expires,
      messages: sent.map((message) => ({
        id: message.id,
        body: message.body,
        createdAt: Date.parse(message.createdAt) || deps.now(),
        // A reply to something that is not being sent stands on its own.
        ...(message.replyTo && ids.has(message.replyTo) ? { replyTo: message.replyTo } : {}),
        // Someone else's words are sent under the name they were written under, and marked as carried over.
        ...(message.author ? { carriedName: message.author.name } : {}),
      })),
    };
  }

  async function create(threadId: string, days: ExpiryDays, includeOthers: boolean): Promise<{ url: string; expiresAt: number | null } | 'rejected'> {
    const session = await signedIn();
    const thread = await deps.store.getThread(threadId);
    if (!thread) throw new BlobError('not-found');
    const expires = EXPIRY[String(days)];
    if (!expires) throw new BlobError('invalid');
    const now = deps.now();
    let current = thread.share;

    // A conversation another account on this device is sharing is theirs to manage.
    if (current && current.owner !== session.ref && current.state !== 'ended') throw new BlobError('forbidden');
    const mineHere = current && current.owner === session.ref ? current : undefined;

    // Already shared (a second press, or the panel reopened): the link there is, not a new one.
    if (mineHere?.state === 'active') {
      if (mineHere.expiresAt === null || mineHere.expiresAt > now) return { url: mineHere.url, expiresAt: mineHere.expiresAt };
      await deps.store.updateThread(threadId, (t) => void (t.share = { state: 'ended', owner: session.ref, endedAt: now }));
      current = { state: 'ended', owner: session.ref, endedAt: now };
    }

    // An earlier attempt whose outcome was never learned. Ask the server before doing anything else.
    let afterEnded = current?.state === 'ended' && current.owner === session.ref;
    let id = '';
    if (mineHere?.state === 'pending') {
      afterEnded = mineHere.afterEnded;
      const same = mineHere.expires === expires && mineHere.includeOthers === includeOthers;
      const existing = (await mine(session)).get(mineHere.id);
      // It never arrived. Asking for the same thing again uses the same id, so that
      // even if the first request is somehow still on its way there is one share, not two.
      if (!existing && same) id = mineHere.id;
      // Different choices, and the first request could still be on its way: too soon to make another.
      if (!existing && !same && now - mineHere.startedAt < SETTLE_MS) throw new BlobError('uncertain');
      if (existing) {
        if (same) {
          // It did go through, and it is what is being asked for again.
          await deps.store.updateThread(threadId, (t) => void (t.share = { state: 'active', id: mineHere.id, owner: session.ref, ...existing, others: includeOthers ? theirIds(thread) : [] }));
          return { url: existing.url, expiresAt: existing.expiresAt };
        }
        // It went through, but the choices have changed since. Nobody was ever shown
        // that link, so it is ended and a new one made with the new choices.
        const ended = await call(session, 'DELETE', `/shares/${codeOf(existing.url)}`);
        if (ended?.status !== 200 && ended?.status !== 410) throw new BlobError('uncertain');
      }
    }

    // Write down what is about to be attempted, before attempting it.
    id ||= deps.newId();
    const restore: ThreadShare | undefined = current?.state === 'ended' ? current : afterEnded ? { state: 'ended', owner: session.ref, endedAt: now } : undefined;
    try {
      await deps.store.updateThread(threadId, (t) => void (t.share = { state: 'pending', id, owner: session.ref, expires, includeOthers, afterEnded, startedAt: now }));
    } catch {
      return 'rejected'; // could not even note the attempt, so nothing was sent
    }
    const putBack = () => deps.store.updateThread(threadId, (t) => (restore ? (t.share = restore) : delete t.share)).catch(() => undefined);

    const reply = await call(session, 'POST', '/shares', await uploadFor(thread, id, expires, includeOthers));
    const made = reply?.status === 200 && isRecord(reply.body) && reply.body.ok === true ? parseSummary(reply.body.share) : null;
    if (made) {
      const others = includeOthers ? theirIds(thread) : [];
      try {
        await deps.store.updateThread(threadId, (t) => void (t.share = { state: 'active', id, owner: session.ref, url: made.url, expiresAt: made.expiresAt, createdAt: made.createdAt, others }));
      } catch (error) {
        // The conversation was deleted while it was being uploaded. Take the copy back down
        // rather than leave a link that nothing on this device could stop.
        if (error instanceof BlobError && error.code === 'not-found') await call(session, 'DELETE', `/shares/${codeOf(made.url)}`);
        // Otherwise it could not be saved: the note is still there, and the next look settles it.
        throw new BlobError('uncertain');
      }
      return { url: made.url, expiresAt: made.expiresAt };
    }
    // The server answered, and the answer was no: 400 (not acceptable), 401, 403, 409, 413, 429.
    // Each of those is decided before anything is written, so nothing was uploaded.
    if (reply && reply.status >= 400 && reply.status < 500) {
      if (reply.status === 401) await sessionEnded();
      await putBack();
      return 'rejected';
    }
    // No answer, a "busy", or an answer that makes no sense: it may or may not have happened.
    // The note stays, so the next attempt or the next refresh finds out.
    throw new BlobError('uncertain');
  }

  async function stop(threadId: string): Promise<void> {
    const session = await signedIn();
    const thread = await deps.store.getThread(threadId);
    const share = thread?.share;
    if (!thread || !share) throw new BlobError('not-found');
    if (share.owner !== session.ref) throw new BlobError('forbidden');
    if (share.state === 'ended') return; // stopping twice is not an error
    if (share.state !== 'active') throw new BlobError('uncertain');
    const reply = await call(session, 'DELETE', `/shares/${codeOf(share.url)}`);
    // 410: it had already ended (its deadline passed). Either way it is over.
    if (reply?.status === 200 || reply?.status === 410) {
      await deps.store.updateThread(threadId, (t) => void (t.share = { state: 'ended', owner: session.ref, endedAt: deps.now() }));
      return;
    }
    if (reply?.status === 401) await sessionEnded();
    if (reply?.status === 403) throw new BlobError('forbidden');
    // Not confirmed: the link may still work, so this device goes on saying it is shared.
    throw new BlobError('uncertain');
  }

  async function refresh(threadId: string): Promise<void> {
    if (!available) return;
    const session = await deps.store.readSession();
    if (!session?.ref || session.expiresAt <= deps.now()) return;
    const ref = session.ref;
    const thread = await deps.store.getThread(threadId);
    let share = thread?.share;
    if (!thread || !share || share.owner !== ref) return;

    if (share.state === 'pending') {
      const pending = share;
      if (inFlight.has(threadId)) return; // the upload is still going; its own answer will settle it
      let found: { url: string; expiresAt: number | null; createdAt: number } | undefined;
      try {
        found = (await mine(session)).get(pending.id);
      } catch {
        return; // still unknown; ask again next time
      }
      // Not there yet is not the same as never: a request that had left could still land.
      if (!found && deps.now() - pending.startedAt < SETTLE_MS) return;
      const settled: ThreadShare | undefined = found ? { state: 'active', id: pending.id, owner: ref, ...found, others: pending.includeOthers ? theirIds(thread) : [] } : pending.afterEnded ? { state: 'ended', owner: ref, endedAt: deps.now() } : undefined;
      await deps.store.updateThread(threadId, (t) => (settled ? (t.share = settled) : delete t.share));
      share = settled;
    }
    if (share?.state !== 'active') return;
    const active = share;
    const ended = () => deps.store.updateThread(threadId, (t) => void (t.share = { state: 'ended', owner: ref, endedAt: deps.now() })).then(() => undefined);

    const reply = await call(session, 'GET', `/shares/${codeOf(active.url)}`);
    if (reply?.status === 410) return ended();
    if (reply?.status === 401) return void (await sessionEnded());
    if (reply?.status !== 200 || !isRecord(reply.body) || !isRecord(reply.body.share) || !Array.isArray(reply.body.messages)) {
      // Could not ask. If its deadline has passed by this device's clock, it has ended all the same.
      if (active.expiresAt !== null && active.expiresAt <= deps.now()) await ended();
      return;
    }
    const expiresAt = typeof reply.body.share.expiresAt === 'number' ? reply.body.share.expiresAt : null;
    const theirs = reply.body.messages.map(parseShared).filter((message): message is SharedMessage => message !== null);
    await deps.store.updateThread(threadId, (t) => {
      if (t.share?.state !== 'active' || t.share.id !== active.id) return;
      t.share = { ...t.share, expiresAt, others: mergeShared(t, theirs, new Set(t.share.others ?? [])) };
    });
  }

  return {
    create(threadId, days, includeOthers) {
      // A second press while the first is still going joins it.
      const going = inFlight.get(threadId);
      if (going) return going;
      const attempt = create(threadId, days, includeOthers).finally(() => inFlight.delete(threadId));
      inFlight.set(threadId, attempt);
      return attempt;
    },
    stop,
    refresh,
  };
}

/* ---------- What comes back from the server is checked like anything else from outside ---------- */

function parseSummary(raw: unknown): { id: string; url: string; expiresAt: number | null; createdAt: number } | null {
  if (!isRecord(raw) || !isId(raw.id) || typeof raw.url !== 'string' || !/^https?:\/\/[^\s/]+\/t\/[A-Za-z0-9_-]{20,100}$/.test(raw.url)) return null;
  if (raw.expiresAt !== null && typeof raw.expiresAt !== 'number') return null;
  return { id: raw.id, url: raw.url, expiresAt: raw.expiresAt as number | null, createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0 };
}

interface SharedMessage {
  id: string;
  body: string;
  replyTo?: string;
  createdAt: number;
  /** Unset for the signed-in person's own words. */
  author?: { name: string; carried?: true };
}

function parseShared(raw: unknown): SharedMessage | null {
  if (!isRecord(raw) || !isId(raw.id) || !isRecord(raw.author)) return null;
  const body = cleanBody(raw.body);
  if (!body) return null;
  const name = typeof raw.author.name === 'string' ? raw.author.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '';
  const message: SharedMessage = { id: raw.id, body, createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0 };
  if (isId(raw.replyTo)) message.replyTo = raw.replyTo;
  // Words carried over from an earlier link are someone else's, whoever uploaded them.
  if (raw.carried === true) message.author = { name: name || 'Someone', carried: true };
  else if (raw.author.isYou !== true) message.author = { name: name || 'Someone' };
  return message;
}

/**
 * Brings other people's replies into the conversation on this device, and
 * drops any that were in this link (`before`) and are no longer on the
 * server. Replies kept from an earlier link, which this link never held, stay.
 * The owner's own messages on the device are never changed or removed by this.
 * Returns the ids of other people's messages in the link now.
 */
function mergeShared(thread: Thread, theirs: SharedMessage[], before: Set<string>): string[] {
  const onServer = new Map(theirs.map((message) => [message.id, message]));
  const local = new Set(thread.messages.map((message) => message.id));
  const first = thread.messages[0];
  const kept: Message[] = [];
  for (const message of thread.messages) {
    if (!message.author) {
      kept.push(message); // the owner's own: untouched
      continue;
    }
    const still = onServer.get(message.id);
    // In the link: keep it, under the name it has now. A changed name shows at once.
    if (still?.author) kept.push({ ...message, author: still.author });
    // Never in this link (kept from an earlier one): stays as it is.
    else if (!before.has(message.id)) kept.push(message);
    // Otherwise it was in this link and its writer took it back: it goes from here too.
  }
  let latest = '';
  for (const message of theirs) {
    if (local.has(message.id)) continue;
    const createdAt = new Date(message.createdAt || Date.now()).toISOString();
    const added: Message = { id: message.id, body: message.body, createdAt };
    if (message.replyTo) added.replyTo = message.replyTo;
    if (message.author) added.author = message.author;
    kept.push(added);
    if (createdAt > latest) latest = createdAt;
  }
  kept.sort((a, b) => (a === first ? -1 : b === first ? 1 : a.createdAt.localeCompare(b.createdAt)));
  thread.messages = kept;
  // A new reply from someone is activity: the conversation moves up the lists.
  if (latest > thread.updatedAt) thread.updatedAt = latest;
  return theirs.filter((message) => message.author).map((message) => message.id);
}
