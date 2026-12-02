/**
 * Things the app remembers in the browser (a view, the player volume, a folder
 * picture), kept per profile: two people on one computer each get their own,
 * and nothing one of them changes moves for the other.
 *
 * ProfileGate says who is signed in (setStorageProfile) before anything else
 * renders. Values saved before this existed belong to nobody yet: a view or a
 * volume is copied to each profile the first time they read it; something
 * that's yours rather than a preference (`claim`) goes to the first profile
 * that reads it, and is gone from the shared spot.
 */
let profileId = '';

export function setStorageProfile(id: string): void {
  profileId = id;
}

const keyFor = (key: string) => (profileId ? `p:${profileId}:${key}` : key);

export const profileStore = {
  get(key: string, opts: { claim?: boolean } = {}): string | null {
    try {
      const own = localStorage.getItem(keyFor(key));
      if (own !== null || !profileId) return own;
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        localStorage.setItem(keyFor(key), legacy);
        if (opts.claim) localStorage.removeItem(key);
      }
      return legacy;
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(keyFor(key), value); } catch { /* private mode: memory only */ }
  },
  remove(key: string): void {
    try { localStorage.removeItem(keyFor(key)); } catch { /* nothing to do */ }
  },
};
