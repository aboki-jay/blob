/** Version of the stored data shape. Bump it and add a migration when the shape changes. */
export const SCHEMA_VERSION = 5;

/**
 * The reactions a comment can be given. A fixed list, so nothing unexpected is
 * ever stored or shown.
 */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Everything Blob remembers about the element a comment is pinned to. */
export interface AnchorDescriptor {
  /** CSS path to the element at the time it was chosen. */
  selector: string;
  /** Lower-case tag name, e.g. "button". */
  tag: string;
  /** Short human name shown in the UI, e.g. `Button "Explore our work"`. */
  label: string;
  /** Element id, when it looks stable rather than generated. */
  id?: string;
  /** Up to 80 characters of the element's own text. Never taken from form fields. */
  text?: string;
  /** Text of the nearest heading above the element; tells repeated elements apart. */
  context?: string;
  /** A few identifying attributes. Never includes values typed by the person. */
  attrs?: Partial<Record<AnchorAttr, string>>;
  /** Up to three class names that do not look machine-generated. */
  classes?: string[];
  /** Where the pin sits inside the element, as fractions of its width and height. */
  offset: { x: number; y: number };
}

export type AnchorAttr = 'role' | 'type' | 'name' | 'href' | 'alt' | 'ariaLabel' | 'testId';

export interface Message {
  id: string;
  body: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /**
   * Set on a reply to one particular comment in the conversation: the id of
   * that comment. Comments added to the conversation itself have none.
   */
  replyTo?: string;
  /**
   * Reactions the guest has given this comment, each at most once, kept in the
   * order of REACTIONS. Left out when there are none. (Added in version 2.)
   */
  reactions?: Reaction[];
  /**
   * Set on a reply someone else wrote, brought back from a shared conversation.
   * A message without one is the device owner's own. `carried` marks words
   * the owner carried over from an earlier link. (Added in version 4.)
   */
  author?: { name: string; carried?: true };
}

/** The four choices under "Link expires". */
export type ShareExpiry = 'never' | '7d' | '14d' | '30d';

/**
 * Where a conversation stands with sharing. `owner` is the account that
 * shared it (the opaque reference the server gives each person for their own
 * account), so another person signed in on the same device is not shown it.
 * (Added in version 4.)
 */
export type ThreadShare =
  /**
   * An upload was started and its outcome is not yet known. `id` is the id
   * the share will have, so the server can be asked whether it happened.
   */
  | { state: 'pending'; id: string; owner: string; expires: ShareExpiry; includeOthers: boolean; afterEnded: boolean; startedAt: number }
  /**
   * Shared now. Times are milliseconds since 1970, as the server gives them;
   * `expiresAt` null means until stopped. `others` lists the messages in this
   * link that other people wrote, as of the last look: replies kept on the
   * device from an earlier link are not part of this one unless they are here.
   */
  | { state: 'active'; id: string; owner: string; url: string; expiresAt: number | null; createdAt: number; others?: string[] }
  /** Was shared; the link no longer works. Sharing again makes a new link. */
  | { state: 'ended'; owner: string; endedAt: number };

export type ThreadStatus = 'open' | 'resolved';

/** One conversation: the first message is the comment, the rest are replies. */
export interface Thread {
  id: string;
  /** Identity of the page this conversation belongs to. See lib/page.ts. */
  pageKey: string;
  /** Website origin, e.g. "https://example.com". */
  origin: string;
  /** Pin number, unique within the page. */
  number: number;
  status: ThreadStatus;
  /**
   * The element the comment is pinned to. For a comment made by dragging a box
   * over several elements this is the first of them, where the pin is drawn.
   */
  anchor: AnchorDescriptor;
  /**
   * The other elements of a comment pinned to several, in the order they were
   * chosen. Absent for a comment pinned to one element. (Added in version 5.)
   */
  more?: AnchorDescriptor[];
  messages: Message[];
  createdAt: string;
  /** Time of the latest comment, reply, resolve or reopen. Lists sort by this. */
  updatedAt: string;
  resolvedAt?: string;
  /** Absent for a conversation that has never been shared. */
  share?: ThreadShare;
}

export interface PageRecord {
  key: string;
  origin: string;
  /** Sanitised address that can be opened again. Never contains credentials. */
  url: string;
  title: string;
  /** Short path shown in lists, e.g. "/pricing". */
  label: string;
}

/** The whole of Blob's saved guest data. Stored under one key. */
export interface BlobData {
  version: number;
  threads: Record<string, Thread>;
  pages: Record<string, PageRecord>;
}

export const THEMES = ['Dark', 'Light', 'System'] as const;
export type Theme = (typeof THEMES)[number];
export const isTheme = (value: unknown): value is Theme => THEMES.some(theme => theme === value);

export interface BlobSettings {
  theme: Theme;
  /** True once the person has chosen "Continue as a Guest". */
  onboarded: boolean;
  /** Centre of the Blob button as fractions of the viewport. */
  blobPosition: { x: number; y: number } | null;
}

/**
 * Who is signed in, as far as Blob's screens need to know. The session's
 * secret is deliberately not part of this: it is stored apart, and only the
 * background ever reads it.
 */
export interface AccountInfo {
  /** The display name on the Blob account. */
  name: string;
  /** When the sign-in ends, in milliseconds since 1970. */
  expiresAt: number;
  /**
   * The server's opaque reference for this account, the same every time this
   * person signs in. Says whose a share is. Missing until the server supplies it.
   */
  ref?: string;
}

/** A sign-in code that has been emailed and is waiting to be typed in. All times are milliseconds since 1970. */
export interface EmailChallenge {
  /** The server's name for this request. */
  id: string;
  /** The address it went to, mostly hidden: "j•••@example.com". */
  maskedEmail: string;
  /** When the code stops working. */
  expiresAt: number;
  /** When another code may be asked for. */
  resendAt: number;
  /** True once five wrong codes have been tried. */
  locked?: boolean;
}

/**
 * A code request in progress, with the address it was sent to. Kept in the
 * browser's memory only, and never the digits themselves.
 */
export interface PendingEmail {
  challenge: EmailChallenge;
  email: string;
}

/** Unsent text, keyed by `new:<pageKey>` or `reply:<threadId>`. */
export type Drafts = Record<string, string>;

/** Websites where the person granted lasting access. Mirrors Chrome's permission state. */
export type EnabledSites = string[];

export const emptyData = (): BlobData => ({ version: SCHEMA_VERSION, threads: {}, pages: {} });
export const defaultSettings = (): BlobSettings => ({ onboarded: false, blobPosition: null, theme: 'Light' });

/** Every element a conversation is pinned to: the first, then any others. */
export const anchorsOf = (thread: Pick<Thread, 'anchor' | 'more'>): AnchorDescriptor[] =>
  Array.isArray(thread.more) ? [thread.anchor, ...thread.more] : [thread.anchor];

/**
 * The short name for where a conversation is pinned. One element is named as
 * it is; several are named after the first, as `Button “Explore” and 2 more`,
 * kept within the length a label may have.
 */
export function groupLabel(anchors: AnchorDescriptor[]): string {
  const [first, ...rest] = anchors;
  if (!first) return '';
  if (rest.length === 0) return first.label;
  const tail = ` and ${rest.length} more`;
  const room = LIMITS.label - tail.length;
  return (first.label.length > room ? `${first.label.slice(0, room - 1)}…` : first.label) + tail;
}

export const LIMITS = {
  body: 5000,
  /** The most elements one comment can be pinned to. */
  anchors: 12,
  anchorText: 80,
  anchorContext: 80,
  label: 80,
  selector: 1000,
  title: 160,
} as const;
