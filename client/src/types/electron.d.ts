export {};

declare global {
  interface Window {
    myFitnessPlan?: {
      /** Opens a native folder dialog; resolves to an absolute path or null if cancelled. */
      pickDirectory: () => Promise<string | null>;
      /** Show a folder in Finder / Explorer. Older desktop builds don't have it. */
      openFolder?: (folder: string) => Promise<boolean>;
      /** A website link asking the app to show a page. Returns a function that stops listening. Older builds don't have it. */
      onNavigate?: (callback: (to: string) => void) => () => void;
      /** The daily reminder: show a sample notification now. Older builds don't have it. */
      reminders?: { test: (time: string) => Promise<boolean> };
    };
  }
}
