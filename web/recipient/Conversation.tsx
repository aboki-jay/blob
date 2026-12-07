import { useEffect, useRef, useState } from 'react';
import globe from '../../assets/icons/globe.svg';
import pin from '../../assets/icons/location-pin.svg';
import type { Shared, SharedMessage } from './api';

/**
 * Reading a shared conversation.
 *
 * Above the card: what the conversation is about (the page's title and
 * address) and who shared it. In the card, as on Blob's own comment card: where
 * the comment is pinned, the original comment, a count of replies, the first
 * three replies, and one button that reveals the rest in place.
 *
 * Everything from the server is shown as plain text. Replying is not built, so
 * there is no reply box here: a box that could not send would be a pretend one.
 */

const SHOWN_FIRST = 3;

const when = (time: number) => {
  const date = new Date(time);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' });
};
const day = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
/** The first letter of a name, for the round tile beside it. Whole characters, never half of one. */
const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? '?';

function Message({ message }: { message: SharedMessage }) {
  return <>
    <span className="recipient-avatar" aria-hidden="true">{initial(message.author)}</span>
    <div className="recipient-said">
      <p className="recipient-byline">
        <strong>{message.isYou ? 'You' : message.author}</strong>
        <time dateTime={new Date(message.createdAt).toISOString()}>{when(message.createdAt)}</time>
        {message.carried && <span className="recipient-carried">From an earlier link</span>}
      </p>
      <p className="recipient-words">{message.body}</p>
    </div>
  </>;
}

export function Conversation({ shared }: { shared: Shared }) {
  const [all, setAll] = useState(false);
  const total = shared.replies.length;
  const hidden = all ? 0 : Math.max(0, total - SHOWN_FIRST);
  const replies = hidden ? shared.replies.slice(0, SHOWN_FIRST) : shared.replies;
  // The button that reveals the rest disappears once pressed, so the keyboard
  // and a screen reader are moved to the first reply it revealed.
  const firstRevealed = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (all) firstRevealed.current?.focus();
  }, [all]);

  return <article className="recipient-thread" aria-labelledby="recipient-thread-heading">
    <header className="recipient-about">
      {shared.pageTitle && <p className="recipient-eyebrow">Shared conversation</p>}
      <h1 id="recipient-thread-heading">{shared.pageTitle || 'Shared conversation'}</h1>
      {shared.pageUrl && <p className="recipient-address"><img src={globe} alt="" />{shared.pageUrl}</p>}
      {(shared.owner || shared.expiresAt !== null) && <p className="recipient-shared-by">
        {shared.owner && <>Shared by {shared.owner}</>}
        {shared.expiresAt !== null && <>{shared.owner && ' · '}Link expires {day(shared.expiresAt)}</>}
      </p>}
    </header>

    <section className="recipient-thread-card" aria-label="Comment and replies">
      {shared.pin && <p className="recipient-pin">
        <img src={pin} alt="" />
        <span><span className="recipient-pin-label">Pinned to:</span> {shared.pin}</span>
      </p>}
      <div className="recipient-message recipient-message--original">
        <Message message={shared.original} />
      </div>
      {total > 0 && <>
        <h2 className="recipient-count">{total} {total === 1 ? 'reply' : 'replies'}</h2>
        <div className="recipient-replies">
          <ol className="recipient-messages">
            {replies.map((message, index) => <li
              key={message.id}
              className="recipient-message"
              ref={all && index === SHOWN_FIRST ? firstRevealed : undefined}
              tabIndex={all && index === SHOWN_FIRST ? -1 : undefined}
            >
              <Message message={message} />
            </li>)}
          </ol>
          {hidden > 0 && <button type="button" className="recipient-more" onClick={() => setAll(true)}>
            View {hidden} more {hidden === 1 ? 'reply' : 'replies'}
          </button>}
        </div>
      </>}
    </section>
  </article>;
}
