/**
 * Which web pages may send a message to the extension: only Blob's own page
 * for recipients, on the sharing server this copy of Blob was built to use.
 *
 * This becomes the manifest's `externally_connectable` list (see
 * wxt.config.ts). No browser, storage or network code here.
 */

/**
 * The list for one build. Empty, so the manifest gets no such line at all,
 * when there is no sharing server, when its address is not encrypted (a
 * developer's own machine), or for the automated browser-test build.
 */
export function pagesAllowedToConnect(apiUrl: unknown, testBuild = false): string[] {
  if (testBuild || typeof apiUrl !== 'string') return [];
  try {
    const url = new URL(apiUrl.trim());
    if (url.protocol !== 'https:') return [];
    // One exact site. Never a pattern that could cover someone else's.
    if (url.hostname.includes('*') || !url.hostname.includes('.')) return [];
    return [`https://${url.hostname}/*`];
  } catch {
    return [];
  }
}
