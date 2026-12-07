/**
 * The message API between Blob's UI and its background service worker.
 *
 * The page overlay and the popup never write storage themselves. They send one
 * of the requests below; the background checks it (`parseRequest`) and performs
 * it. Everything in a request is treated as untrusted input.
 */

import { cleanBody, isId, isRecord, parseAnchor, parseMoreAnchors } from './input';
import { LIMITS, REACTIONS, isTheme, type AnchorDescriptor, type BlobSettings, type Reaction, type ThreadStatus } from './types';
import { FEEDBACK_MAX, RATINGS, type Rating } from './feedback';
import type { ErrorCode } from './storage/store';

export type Request =
  | { type: 'thread/create'; id: string; messageId: string; href: string; title: string; anchor: AnchorDescriptor; more?: AnchorDescriptor[]; body: string }
  | { type: 'thread/reply'; threadId: string; messageId: string; body: string; replyTo?: string }
  | { type: 'thread/status'; threadId: string; status: ThreadStatus }
  /** Add (`on`) or take back one of the fixed reactions on a comment. */
  | { type: 'thread/react'; threadId: string; messageId: string; emoji: Reaction; on: boolean }
  | { type: 'thread/reattach'; threadId: string; anchor: AnchorDescriptor; more?: AnchorDescriptor[] }
  | { type: 'thread/delete'; threadId: string }
  | { type: 'draft/set'; key: string; text: string }
  | { type: 'settings/set'; settings: Partial<BlobSettings> }
  /** Can feedback be sent from this copy of Blob? */
  | { type: 'feedback/status' }
  /** Send the feedback form to the Blob project. The only request that leaves the device. */
  | { type: 'feedback/send'; rating: Rating; text: string }
  /** Is signing in possible in this copy of Blob, and is anyone signed in? */
  | { type: 'account/status' }
  /** Opens Google's sign-in window. Uploads nothing: comments stay on the device. */
  | { type: 'account/sign-in' }
  /** Ends the sign-in. Everything saved on the device is kept. */
  | { type: 'account/sign-out' }
  /** Popup only: email a sign-in code. `previousId` is the request it replaces after a corrected address. */
  | { type: 'auth/email-request'; email: string; previousId?: string }
  /** Popup only: email a fresh code to the same address. */
  | { type: 'auth/email-resend'; id: string }
  /** Popup only: check a code. The digits go to the server and are not stored. `attemptId` is reused on a retry. */
  | { type: 'auth/email-verify'; id: string; code: string; attemptId: string }
  /**
   * Share a conversation and get its link. The one request that uploads a
   * comment. `days` is the choice under "Link expires": null for until stopped.
   */
  | { type: 'share/create'; threadId: string; days: null | 7 | 14 | 30; includeOthers: boolean }
  /** Stop sharing: the link dies and the server's copy is deleted. */
  | { type: 'share/stop'; threadId: string }
  /** Bring the account and one conversation's sharing up to date. Uploads nothing. */
  | { type: 'share/refresh'; threadId: string }
  /** Change the account's display name, everywhere. */
  | { type: 'account/rename'; name: string }
  /** Popup only: show Blob on a tab the person just clicked the toolbar button on. */
  | { type: 'tab/activate'; tabId: number }
  /** Popup only: stop showing Blob on a website. Saved comments are kept. */
  | { type: 'site/disable'; origin: string };

export type Response<T = unknown> = { ok: true; data: T } | { ok: false; error: ErrorCode; message?: string };

/** Messages the background or popup sends to the overlay in a tab. */
export type OverlayCommand = { type: 'overlay/ping' } | { type: 'overlay/open' } | { type: 'overlay/unmount' };

const DRAFT_KEY = /^(new|reply):.{1,2100}$/s;
/** The server's name for an emailed-code request. */
const isChallengeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value);

// The checks shared with the sharing server live in input.ts.
export { cleanBody, parseAnchor };

/** Returns a checked request, or null if the message is not one Blob understands. */
export function parseRequest(raw: unknown): Request | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;
  switch (raw.type) {
    case 'thread/create': {
      const anchor = parseAnchor(raw.anchor);
      const body = cleanBody(raw.body);
      // The other elements, when the comment is pinned to several.
      const more = parseMoreAnchors(raw.more);
      if (!isId(raw.id) || !isId(raw.messageId) || !anchor || !more || !body) return null;
      if (typeof raw.href !== 'string' || raw.href.length > 4000) return null;
      const title = typeof raw.title === 'string' ? raw.title : '';
      return { type: raw.type, id: raw.id, messageId: raw.messageId, href: raw.href, title, anchor, ...(more.length ? { more } : {}), body };
    }
    case 'thread/reply': {
      const body = cleanBody(raw.body);
      if (!isId(raw.threadId) || !isId(raw.messageId) || !body) return null;
      if (raw.replyTo !== undefined && !isId(raw.replyTo)) return null;
      const reply = { type: raw.type, threadId: raw.threadId, messageId: raw.messageId, body } as const;
      return raw.replyTo ? { ...reply, replyTo: raw.replyTo } : reply;
    }
    case 'thread/status':
      if (!isId(raw.threadId) || (raw.status !== 'open' && raw.status !== 'resolved')) return null;
      return { type: raw.type, threadId: raw.threadId, status: raw.status };
    case 'thread/react': {
      // Only the reactions Blob offers: never free text from the page.
      const emoji = REACTIONS.find((reaction) => reaction === raw.emoji);
      if (!isId(raw.threadId) || !isId(raw.messageId) || !emoji || typeof raw.on !== 'boolean') return null;
      return { type: raw.type, threadId: raw.threadId, messageId: raw.messageId, emoji, on: raw.on };
    }
    case 'thread/reattach': {
      const anchor = parseAnchor(raw.anchor);
      const more = parseMoreAnchors(raw.more);
      if (!isId(raw.threadId) || !anchor || !more) return null;
      return { type: raw.type, threadId: raw.threadId, anchor, ...(more.length ? { more } : {}) };
    }
    case 'thread/delete':
      return isId(raw.threadId) ? { type: raw.type, threadId: raw.threadId } : null;
    case 'draft/set':
      if (typeof raw.key !== 'string' || !DRAFT_KEY.test(raw.key) || typeof raw.text !== 'string') return null;
      return { type: raw.type, key: raw.key, text: raw.text.slice(0, LIMITS.body) };
    case 'settings/set': {
      if (!isRecord(raw.settings)) return null;
      const settings: Partial<BlobSettings> = {};
      if ('theme' in raw.settings) {
        if (!isTheme(raw.settings.theme)) return null;
        settings.theme = raw.settings.theme;
      }
      if (typeof raw.settings.onboarded === 'boolean') settings.onboarded = raw.settings.onboarded;
      const pos = raw.settings.blobPosition;
      if (isRecord(pos) && typeof pos.x === 'number' && typeof pos.y === 'number') {
        settings.blobPosition = { x: pos.x, y: pos.y };
      }
      return { type: raw.type, settings };
    }
    case 'feedback/status':
    case 'account/status':
    case 'account/sign-in':
    case 'account/sign-out':
      return { type: raw.type };
    case 'feedback/send': {
      const rating = raw.rating === undefined ? '' : raw.rating;
      if (rating !== '' && !(RATINGS as readonly unknown[]).includes(rating)) return null;
      if (raw.text !== undefined && typeof raw.text !== 'string') return null;
      const text = (raw.text ?? '').trim();
      // Something must be said: a rating, some text, or both.
      if (text.length > FEEDBACK_MAX || (!rating && !text)) return null;
      return { type: raw.type, rating: rating as Rating, text };
    }
    case 'auth/email-request': {
      // The server decides whether it is a real address; here it only has to be a sensible piece of text.
      if (typeof raw.email !== 'string' || !raw.email.trim() || raw.email.length > 254) return null;
      if (raw.previousId !== undefined && !isChallengeId(raw.previousId)) return null;
      const request = { type: raw.type, email: raw.email.trim() } as const;
      return raw.previousId ? { ...request, previousId: raw.previousId } : request;
    }
    case 'auth/email-resend':
      return isChallengeId(raw.id) ? { type: raw.type, id: raw.id } : null;
    case 'auth/email-verify':
      if (!isChallengeId(raw.id) || typeof raw.code !== 'string' || !/^[0-9]{6}$/.test(raw.code) || !isId(raw.attemptId)) return null;
      return { type: raw.type, id: raw.id, code: raw.code, attemptId: raw.attemptId };
    case 'share/create':
      if (!isId(raw.threadId) || typeof raw.includeOthers !== 'boolean') return null;
      if (raw.days !== null && raw.days !== 7 && raw.days !== 14 && raw.days !== 30) return null;
      return { type: raw.type, threadId: raw.threadId, days: raw.days, includeOthers: raw.includeOthers };
    case 'share/stop':
    case 'share/refresh':
      return isId(raw.threadId) ? { type: raw.type, threadId: raw.threadId } : null;
    case 'account/rename': {
      if (typeof raw.name !== 'string') return null;
      const name = raw.name.replace(/\s+/g, ' ').trim();
      return name && name.length <= 60 ? { type: raw.type, name } : null;
    }
    case 'tab/activate':
      return typeof raw.tabId === 'number' && Number.isInteger(raw.tabId) ? { type: raw.type, tabId: raw.tabId } : null;
    case 'site/disable':
      return typeof raw.origin === 'string' && raw.origin.length < 300 ? { type: raw.type, origin: raw.origin } : null;
    default:
      return null;
  }
}

/** A fresh id for a conversation or message. Made once per attempt, so a retry reuses it. */
export function newId(): string {
  return crypto.randomUUID();
}
