import { describe, expect, it } from 'vitest';
import { pagesAllowedToConnect } from '../../lib/connect';

describe('which web pages may message the extension', () => {
  it("allows only Blob's own page on the build's sharing server", () => {
    expect(pagesAllowedToConnect('https://blob.example.com')).toEqual(['https://blob.example.com/*']);
    expect(pagesAllowedToConnect(' https://blob.example.com/api/v1?x=1 ')).toEqual(['https://blob.example.com/*']);
    expect(pagesAllowedToConnect('https://BLOB.Example.com:8443')).toEqual(['https://blob.example.com/*']);
  });

  it('allows none when there is no sharing server', () => {
    for (const value of [undefined, null, '', '   ', 'not an address', 42]) {
      expect(pagesAllowedToConnect(value)).toEqual([]);
    }
  });

  it('allows none for an address that is not encrypted, such as a developer’s own machine', () => {
    expect(pagesAllowedToConnect('http://127.0.0.1:8787')).toEqual([]);
    expect(pagesAllowedToConnect('http://localhost:8787')).toEqual([]);
    expect(pagesAllowedToConnect('http://blob.example.com')).toEqual([]);
  });

  it('never allows a pattern that could cover someone else’s site', () => {
    expect(pagesAllowedToConnect('https://*.example.com')).toEqual([]);
    expect(pagesAllowedToConnect('https://*')).toEqual([]);
    expect(pagesAllowedToConnect('https://localhost')).toEqual([]);
  });

  it('allows none in the build made for automated browser tests', () => {
    expect(pagesAllowedToConnect('https://blob.example.com', true)).toEqual([]);
  });
});
