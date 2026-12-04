/**
 * Connects the share panel (share.tsx) to the background.
 *
 * The panel is given two things: a record of where the open conversation
 * stands with sharing, worked out from what is saved on this device, and the
 * actions it can ask for. Each action is a validated message to the
 * background; the session's secret never comes here, and nothing is uploaded
 * until "Share and copy link" is pressed.
 */

import { useEffect, useMemo, useState } from 'react';
import { shareViewFor } from '@/lib/share';
import type { AccountInfo, Thread } from '@/lib/types';
import { send, type AccountControls } from './client';
import type { ShareActions, ShareRecord } from './share';

const LOCAL: ShareRecord = { kind: 'local' };
/** The longest wait a browser timer can be given. */
const LONGEST_TIMER = 2 ** 31 - 1;

/** Sharing can be said, for certain, not to have uploaded anything when the background answers with one of these. */
const NOTHING_UPLOADED = new Set(['rejected', 'forbidden', 'invalid', 'not-found', 'unavailable']);

/**
 * The share panel's record and actions for the conversation that is open.
 * `visible` is whether the drawer is showing it: each time it is, the account
 * and the conversation's sharing are brought up to date.
 */
export function useSharing(
  thread: Thread | undefined,
  stored: AccountInfo | null,
  account: AccountControls,
  visible: boolean,
): { record: ShareRecord; actions: ShareActions | undefined } {
  const threadId = thread?.id;
  const signedIn = Boolean(account.account);
  const ref = signedIn ? stored?.ref : undefined;
  const [, setTick] = useState(0);
  const { view: record, theirs }: { view: ShareRecord; theirs: boolean } = thread ? shareViewFor(thread, ref, Date.now()) : { view: LOCAL, theirs: false };

  // Opening the conversation, or the drawer again: ask the server how things stand. Uploads nothing.
  useEffect(() => {
    if (threadId && visible && signedIn && account.available) void send({ type: 'share/refresh', threadId });
  }, [threadId, visible, signedIn, account.available]);

  // A link with a deadline ends on the dot, even while the panel is open.
  const deadline = record.kind === 'active' ? record.expiresAt : null;
  useEffect(() => {
    if (deadline === null || !threadId) return;
    const timer = setTimeout(() => {
      setTick((tick) => tick + 1);
      void send({ type: 'share/refresh', threadId });
    }, Math.min(Math.max(0, deadline - Date.now()), LONGEST_TIMER));
    return () => clearTimeout(timer);
  }, [deadline, threadId]);

  const usable = Boolean(threadId && account.available && ref && !theirs);
  const actions = useMemo<ShareActions | undefined>(() => {
    if (!usable || !threadId) return undefined;
    const refresh = () => void send({ type: 'share/refresh', threadId });
    return {
      async create(days, includeOtherReplies) {
        const reply = await send<{ url: string }>({ type: 'share/create', threadId, days, includeOthers: includeOtherReplies });
        if (reply.ok) {
          refresh();
          return { url: reply.data.url };
        }
        if (NOTHING_UPLOADED.has(reply.error)) return 'rejected';
        // Anything else: it may have happened. The panel says so, and the next attempt asks the server first.
        throw new Error(reply.error);
      },
      async stop() {
        const reply = await send({ type: 'share/stop', threadId });
        if (!reply.ok) throw new Error(reply.error);
      },
      async rename(name) {
        const reply = await send({ type: 'account/rename', name });
        if (!reply.ok) throw new Error(reply.error);
        refresh();
      },
    };
  }, [usable, threadId]);

  return { record, actions };
}
