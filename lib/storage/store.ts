/**
 * Blob's storage layer.
 *
 * All guest data lives in extension-owned `chrome.storage.local`, never in the
 * website's own storage. Only the background service worker writes, and it
 * writes one change at a time (see `BlobStore.mutate`), so two tabs saving at
 * the same moment cannot overwrite each other. Any context may read.
 */

import {
  REACTIONS,
  SCHEMA_VERSION,
  defaultSettings,
  isTheme,
  emptyData,
  type AccountInfo,
  type AnchorDescriptor,
  type BlobData,
  type BlobSettings,
  type Drafts,
  type EnabledSites,
  type PageRecord,
  type PendingEmail,
  type Reaction,
  type Thread,
  type ThreadStatus,
} from '../types';
import type { PageInfo } from '../page';

/** The part of `chrome.storage.local` Blob relies on. Tests pass a fake. */
export interface StorageArea {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const KEYS = {
  data: 'blob:data',
  settings: 'blob:settings',
  drafts: 'blob:drafts',
  sites: 'blob:sites',
  /** Who is signed in: name and expiry only. (Added for Milestone 2; absent for guests.) */
  account: 'blob:account',
} as const;

/**
 * The signed-in session's secret. Kept out of KEYS on purpose: the overlay
 * reads every key in KEYS into the page's copy of Blob, and the secret must
 * never be there. Only the background reads this.
 */
export const SESSION_KEY = 'blob:session';

export interface Session extends AccountInfo {
  token: string;
}

export type ErrorCode =
  | 'invalid'
  | 'not-found'
  | 'forbidden'
  | 'storage-failed'
  | 'newer-schema'
  | 'unsupported-page'
  /** Feedback: sending is not set up, or the attempt failed. */
  | 'unavailable'
  | 'send-failed'
  /** Signing in: the person closed Google's window, or it did not work. */
  | 'cancelled'
  | 'sign-in-failed'
  /** Sharing: it is certain nothing was uploaded. */
  | 'rejected'
  /** Sharing: the request may or may not have taken effect; ask again before assuming either. */
  | 'uncertain';

export class BlobError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'BlobError';
  }
}

type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

/**
 * Upgrades from older versions, keyed by the version they upgrade *from*.
 * When the shape changes: bump SCHEMA_VERSION and add
 * `[oldVersion]: (data) => upgraded` here so existing guest comments survive.
 */
const MIGRATIONS: Record<number, Migration> = {
  // Version 2 lets a comment carry reactions. Comments saved before have none,
  // so nothing in them needs changing.
  1: (data) => ({ ...data, version: 2 }),
  // Theme lives in the settings key. Older settings acquire Light in parseSettings.
  2: (data) => ({ ...data, version: 3 }),
  // Version 4 lets a conversation carry where it stands with sharing, and a
  // message say who else wrote it. Conversations saved before were never
  // shared and are all the owner's own, so nothing in them needs changing.
  3: (data) => ({ ...data, version: 4 }),
  // Version 5 lets a conversation be pinned to several elements: the first
  // stays where it always was, the others are listed beside it. Conversations
  // saved before are pinned to one element, so nothing in them needs changing.
  4: (data) => ({ ...data, version: 5 }),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Turns whatever is in storage into current-version data, or throws. */
export function migrate(raw: unknown): BlobData {
  if (raw === undefined || raw === null) return emptyData();
  if (!isRecord(raw) || typeof raw.version !== 'number') {
    throw new BlobError('invalid', 'Stored data is not in a recognised shape.');
  }
  if (raw.version > SCHEMA_VERSION) {
    // Written by a newer Blob. Refuse to touch it rather than damage it.
    throw new BlobError('newer-schema', 'Stored data was written by a newer version of Blob.');
  }
  let data = raw;
  while ((data.version as number) < SCHEMA_VERSION) {
    const step = MIGRATIONS[data.version as number];
    if (!step) throw new BlobError('invalid', `No migration from version ${String(data.version)}.`);
    data = step(data);
  }
  return {
    version: SCHEMA_VERSION,
    threads: isRecord(data.threads) ? (data.threads as BlobData['threads']) : {},
    pages: isRecord(data.pages) ? (data.pages as BlobData['pages']) : {},
  };
}

export async function readData(area: StorageArea): Promise<BlobData> {
  const stored = await area.get(KEYS.data);
  return migrate(stored[KEYS.data]);
}

export function parseSettings(raw: unknown): BlobSettings {
  const settings = defaultSettings();
  if (!isRecord(raw)) return settings;
  if (typeof raw.onboarded === 'boolean') settings.onboarded = raw.onboarded;
  if (isTheme(raw.theme)) settings.theme = raw.theme;
  const pos = raw.blobPosition;
  if (isRecord(pos) && typeof pos.x === 'number' && typeof pos.y === 'number') {
    settings.blobPosition = { x: clamp01(pos.x), y: clamp01(pos.y) };
  }
  return settings;
}

export function parseDrafts(raw: unknown): Drafts {
  if (!isRecord(raw)) return {};
  const drafts: Drafts = {};
  for (const [key, text] of Object.entries(raw)) if (typeof text === 'string') drafts[key] = text;
  return drafts;
}

export function parseSites(raw: unknown): EnabledSites {
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
}

export function parseAccount(raw: unknown): AccountInfo | null {
  if (!isRecord(raw) || typeof raw.name !== 'string' || !raw.name || typeof raw.expiresAt !== 'number') return null;
  const account: AccountInfo = { name: raw.name.slice(0, 60), expiresAt: raw.expiresAt };
  if (typeof raw.ref === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(raw.ref)) account.ref = raw.ref;
  return account;
}

/**
 * Where a pending email-code request is kept. This key is used in
 * chrome.storage.session (the browser's memory), not in the saved storage the
 * rest of this file looks after, and it is never among KEYS.
 */
export const PENDING_EMAIL_KEY = 'blob:pending-email';

/** Returns a pending email-code request, or null if what was stored is not one. */
export function parsePendingEmail(raw: unknown): PendingEmail | null {
  if (!isRecord(raw) || typeof raw.email !== 'string' || !raw.email || raw.email.length > 254) return null;
  const c = raw.challenge;
  if (!isRecord(c) || typeof c.id !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(c.id)) return null;
  if (typeof c.maskedEmail !== 'string' || !c.maskedEmail || c.maskedEmail.length > 270) return null;
  if (typeof c.expiresAt !== 'number' || typeof c.resendAt !== 'number' || !Number.isFinite(c.expiresAt) || !Number.isFinite(c.resendAt)) return null;
  const challenge = { id: c.id, maskedEmail: c.maskedEmail, expiresAt: c.expiresAt, resendAt: c.resendAt };
  return { email: raw.email, challenge: c.locked === true ? { ...challenge, locked: true } : challenge };
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5);

export interface CreateThreadInput {
  id: string;
  messageId: string;
  page: PageInfo;
  title: string;
  anchor: AnchorDescriptor;
  /** The other elements, for a comment pinned to several. */
  more?: AnchorDescriptor[];
  body: string;
}

export class BlobStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly area: StorageArea,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** Runs one task after every earlier task has finished, even if they failed. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async write(items: Record<string, unknown>): Promise<void> {
    try {
      await this.area.set(items);
    } catch (error) {
      throw new BlobError('storage-failed', error instanceof Error ? error.message : String(error));
    }
  }

  private async read(key: string): Promise<unknown> {
    try {
      return (await this.area.get(key))[key];
    } catch (error) {
      throw new BlobError('storage-failed', error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * Read, change, write: as one step. Nothing is written if `change` throws,
   * and nothing is reported as saved unless the write succeeded.
   */
  private mutate<T>(change: (data: BlobData) => T): Promise<T> {
    return this.enqueue(async () => {
      const data = migrate(await this.read(KEYS.data));
      const result = change(data);
      await this.write({ [KEYS.data]: data });
      return result;
    });
  }

  /** Safe to call twice with the same id: the second call changes nothing. */
  createThread(input: CreateThreadInput): Promise<Thread> {
    return this.mutate((data) => {
      const existing = data.threads[input.id];
      if (existing) return existing;
      const now = this.now();
      const { page } = input;
      const onPage = Object.values(data.threads).filter((t) => t.pageKey === page.key);
      const thread: Thread = {
        id: input.id,
        pageKey: page.key,
        origin: page.origin,
        number: onPage.reduce((max, t) => Math.max(max, t.number), 0) + 1,
        status: 'open',
        anchor: input.anchor,
        ...(input.more?.length ? { more: input.more } : {}),
        messages: [{ id: input.messageId, body: input.body, createdAt: now }],
        createdAt: now,
        updatedAt: now,
      };
      data.threads[thread.id] = thread;
      data.pages[page.key] = {
        key: page.key,
        origin: page.origin,
        url: page.url,
        title: input.title,
        label: page.label,
      };
      return thread;
    });
  }

  /**
   * Adds a comment to a conversation. With `replyTo`, it is filed as a reply
   * to that comment. Replies are one level deep: replying to a reply joins the
   * same group. Safe to call twice with the same messageId.
   */
  addReply(threadId: string, messageId: string, body: string, replyTo?: string): Promise<Thread> {
    return this.mutate((data) => {
      const thread = data.threads[threadId];
      if (!thread) throw new BlobError('not-found');
      if (thread.messages.some((m) => m.id === messageId)) return thread;
      const now = this.now();
      const message: Thread['messages'][number] = { id: messageId, body, createdAt: now };
      if (replyTo) {
        const target = thread.messages.find((m) => m.id === replyTo);
        if (!target) throw new BlobError('not-found');
        message.replyTo = target.replyTo ?? target.id;
      }
      thread.messages.push(message);
      thread.updatedAt = now;
      return thread;
    });
  }

  /**
   * Adds or removes one of the guest's reactions on a comment. Saying the same
   * thing twice changes nothing, so a retry is safe. It does not count as
   * activity: the conversation keeps its place in lists.
   */
  setReaction(threadId: string, messageId: string, emoji: Reaction, on: boolean): Promise<Thread> {
    return this.mutate((data) => {
      const thread = data.threads[threadId];
      const message = thread?.messages.find((m) => m.id === messageId);
      if (!thread || !message) throw new BlobError('not-found');
      const chosen = new Set(Array.isArray(message.reactions) ? message.reactions : []);
      if (on) chosen.add(emoji);
      else chosen.delete(emoji);
      // Kept in the fixed order, and only ever the known reactions.
      const reactions = REACTIONS.filter((reaction) => chosen.has(reaction));
      if (reactions.length) message.reactions = reactions;
      else delete message.reactions;
      return thread;
    });
  }

  setStatus(threadId: string, status: ThreadStatus): Promise<Thread> {
    return this.mutate((data) => {
      const thread = data.threads[threadId];
      if (!thread) throw new BlobError('not-found');
      if (thread.status === status) return thread;
      const now = this.now();
      thread.status = status;
      thread.updatedAt = now;
      if (status === 'resolved') thread.resolvedAt = now;
      else delete thread.resolvedAt;
      return thread;
    });
  }

  /**
   * Points an existing conversation at a new element, or a new set of them.
   * The whole of the old location is replaced. Messages are untouched.
   */
  reattach(threadId: string, anchor: AnchorDescriptor, more?: AnchorDescriptor[]): Promise<Thread> {
    return this.mutate((data) => {
      const thread = data.threads[threadId];
      if (!thread) throw new BlobError('not-found');
      thread.anchor = anchor;
      if (more?.length) thread.more = more;
      else delete thread.more;
      return thread;
    });
  }

  /** Removes a conversation and its replies. Deleting twice is not an error. */
  deleteThread(threadId: string): Promise<void> {
    return this.enqueue(async () => {
      const data = migrate(await this.read(KEYS.data));
      const thread = data.threads[threadId];
      const drafts = parseDrafts(await this.read(KEYS.drafts));
      const draftKey = `reply:${threadId}`;
      if (!thread && !(draftKey in drafts)) return;
      if (thread) {
        delete data.threads[threadId];
        const pageStillUsed = Object.values(data.threads).some((t) => t.pageKey === thread.pageKey);
        if (!pageStillUsed) delete data.pages[thread.pageKey];
      }
      delete drafts[draftKey];
      await this.write({ [KEYS.data]: data, [KEYS.drafts]: drafts });
    });
  }

  /** One conversation as it is saved now, or null. */
  async getThread(threadId: string): Promise<Thread | null> {
    return migrate(await this.read(KEYS.data)).threads[threadId] ?? null;
  }

  /** The saved record of a page (its sanitised address and title), or null. */
  async readPage(pageKey: string): Promise<PageRecord | null> {
    return migrate(await this.read(KEYS.data)).pages[pageKey] ?? null;
  }

  /**
   * Changes one conversation in place, as one step with everything else that
   * writes. Used for its sharing state and for replies brought back from the
   * server. Throws 'not-found' if the conversation has been deleted meanwhile.
   */
  updateThread(threadId: string, change: (thread: Thread) => void): Promise<Thread> {
    return this.mutate((data) => {
      const thread = data.threads[threadId];
      if (!thread) throw new BlobError('not-found');
      change(thread);
      return thread;
    });
  }

  /** Saves unsent text. Empty text removes the draft. */
  setDraft(key: string, text: string): Promise<void> {
    return this.enqueue(async () => {
      const drafts = parseDrafts(await this.read(KEYS.drafts));
      if (text) drafts[key] = text;
      else if (key in drafts) delete drafts[key];
      else return;
      await this.write({ [KEYS.drafts]: drafts });
    });
  }

  updateSettings(patch: Partial<BlobSettings>): Promise<BlobSettings> {
    return this.enqueue(async () => {
      const settings = parseSettings({ ...parseSettings(await this.read(KEYS.settings)), ...patch });
      await this.write({ [KEYS.settings]: settings });
      return settings;
    });
  }

  /**
   * Saves who is signed in, or with null forgets them. The name and the secret
   * are written together, so there is never one without the other. Guest
   * comments are not touched either way.
   */
  setSession(session: Session | null): Promise<void> {
    return this.enqueue(() =>
      this.write({
        [KEYS.account]: session ? { name: session.name, expiresAt: session.expiresAt, ...(session.ref ? { ref: session.ref } : {}) } : null,
        [SESSION_KEY]: session ? session.token : null,
      }),
    );
  }

  /** Background only. Null when nobody is signed in or the stored sign-in is incomplete. */
  async readSession(): Promise<Session | null> {
    const account = parseAccount(await this.read(KEYS.account));
    const token = await this.read(SESSION_KEY);
    return account && typeof token === 'string' && token ? { ...account, token } : null;
  }

  setSites(sites: EnabledSites): Promise<void> {
    return this.enqueue(() => this.write({ [KEYS.sites]: sites }));
  }
}
