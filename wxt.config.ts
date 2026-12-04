import { defineConfig } from 'wxt';
import { pagesAllowedToConnect } from './lib/connect';

// Blob asks for the minimum up front:
// - activeTab + scripting: show Blob on the current tab after a toolbar click.
// - storage: keep guest comments on this device.
// - identity: open Google's own sign-in window when the person chooses to sign
//   in. It gives Blob no access to anything in their Google account.
// Lasting access to a website is an *optional* permission the person grants per
// site from the toolbar popup. Nothing here grants access to every website.

// A public key, which fixes the extension's ID (afckmoackeidmenkdkpegmhfjcbnkdac)
// wherever it is loaded from. Google's sign-in returns to an address made from
// that ID, so without this, sign-in would only work from one folder on one
// machine. It is not a secret: its private half was never saved, and is not
// needed. The Chrome Web Store assigns its own ID and does not accept this
// field, so it must be left out of a build made for the store.
const EXTENSION_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA15RP7n6Do48viaTEs7AoOj+ti/8CJd46ZVcw4HwRcfgIb14gOp/hN2kAYY8U+p46rbmAJHxeplIztZvgZO4KTtlMWZyW/vXxa0Ef7c3qV7Gz5FN/WgiZqpBHlYhm1fb/rVNbcQ6NP565wW4PMW6wbuBFpGZulU1gd2JrxFujrpODvOmK/7uulik/lKGhhaPoQmSkpiyKXUF1D5XcvtPZYV2Jtt4Re8NHnu/s8/Kv1Xpn99crKxXP3Zr9kj1VwMuOA1nTaS2j8lcDrB59qoBMQVao8s9LAIdxqJpjP6uO+/a7zEa0KDj9237d1HOltgp9AHHOfbyBDRHHBKGp6pSstwIDAQAB';

// Blob's own web page for recipients (the sharing server's /t/<code>) is the
// one page allowed to send the extension a message, so that it can later offer
// "Open on the page". Nothing in the extension listens yet. No other website
// can do this, and it gives the page no access to comments or to any site.
const connectable = (mode: string) => {
  const matches = pagesAllowedToConnect((import.meta.env as Record<string, unknown>).WXT_API_URL, mode === 'e2e');
  return matches.length ? { externally_connectable: { matches } } : {};
};

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  // The build made for automated browser tests is marked as such, so it never
  // signs in to a real server even when .env.local names one (see lib/account.ts).
  vite: ({ mode }) => ({ define: { __BLOB_TEST_BUILD__: JSON.stringify(mode === 'e2e') } }),
  manifest: ({ mode }) => ({
    name: 'Blob',
    description: 'Leave persistent comments on parts of any website. Comments stay on this device.',
    key: EXTENSION_KEY,
    permissions: ['activeTab', 'identity', 'scripting', 'storage'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    // The e2e build may inject into the local fixture server without a toolbar
    // click, because automated tests cannot click the browser toolbar.
    ...(mode === 'e2e' ? { host_permissions: ['http://127.0.0.1/*'] } : {}),
    ...connectable(mode),
    action: { default_title: 'Blob' },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  }),
});
