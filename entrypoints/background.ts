import { API_URL, GOOGLE_CLIENT_ID, createAccountService } from '@/lib/account';
import { FEEDBACK_ENDPOINT, postFeedback } from '@/lib/feedback';
import { handleRequest, type Sender } from '@/lib/handler';
import { createShareService } from '@/lib/share';
import { activateTab, disableSite, showOnOpenTabs, syncSites } from '@/lib/sites';
import { BlobStore, PENDING_EMAIL_KEY, type StorageArea } from '@/lib/storage/store';

/**
 * The background service worker. Chrome starts and stops it at will, so it
 * keeps nothing important in memory: every request reads storage afresh.
 * It is the only part of Blob that writes storage.
 */
export default defineBackground(() => {
  const store = new BlobStore(browser.storage.local as unknown as StorageArea);

  // Signing in. Google's window is opened from here, not from the popup: the
  // popup closes as soon as another window takes focus, and would take an
  // unfinished sign-in with it.
  const account = createAccountService({
    store,
    apiUrl: browser.identity ? API_URL : '',
    clientId: GOOGLE_CLIENT_ID,
    redirectUrl: () => browser.identity.getRedirectURL(),
    launch: (url) => browser.identity.launchWebAuthFlow({ url, interactive: true }),
    fetch: (url, init) => fetch(url, init),
    now: Date.now,
    nonce: () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
    // A code request in progress lives in the browser's memory: it survives this
    // worker being stopped and the popup being closed, is never written to disk,
    // is not readable from web pages, and is gone when the browser closes.
    pending: browser.storage.session
      ? {
          read: async () => (await browser.storage.session.get(PENDING_EMAIL_KEY))[PENDING_EMAIL_KEY],
          write: (value) => (value ? browser.storage.session.set({ [PENDING_EMAIL_KEY]: value }) : browser.storage.session.remove(PENDING_EMAIL_KEY)),
        }
      : undefined,
  });

  // Sharing. The only place a comment is uploaded from, and only when asked to.
  const share = createShareService({
    store,
    apiUrl: browser.identity ? API_URL : '',
    fetch: (url, init) => fetch(url, init),
    now: Date.now,
    newId: () => crypto.randomUUID(),
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only Blob's own popup and overlay can reach this listener; web pages cannot.
    if (sender.id !== browser.runtime.id) return false;
    const info: Sender = {
      fromExtensionPage: !sender.tab && (sender.url ?? '').startsWith(browser.runtime.getURL('')),
      pageOrigin: sender.tab ? originOf(sender.url ?? sender.tab.url) : undefined,
    };
    void handleRequest(message, info, {
      store,
      account,
      share,
      activateTab,
      disableSite: (pattern) => disableSite(pattern, store),
      feedback: {
        enabled: Boolean(FEEDBACK_ENDPOINT),
        send: (input) => postFeedback(input, browser.runtime.getManifest().version),
      },
    }).then(sendResponse);
    return true; // the response is sent asynchronously
  });

  // Site access can change from the popup or from Chrome's own settings.
  browser.permissions.onAdded.addListener((added) => {
    void syncSites(store).then(() => showOnOpenTabs(added.origins ?? []));
  });
  browser.permissions.onRemoved.addListener(() => void syncSites(store));

  browser.runtime.onInstalled.addListener(() => void syncSites(store));
  browser.runtime.onStartup.addListener(() => void syncSites(store));
});

function originOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
}
