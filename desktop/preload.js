/**
 * Preload bridge for the renderer (Settings folder picker, etc.).
 * Kept minimal: contextIsolation stays on; only expose what the UI needs.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('myFitnessPlan', {
  /** Opens a native folder dialog; resolves to an absolute path or null if cancelled. */
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),
  // Show a folder (e.g. where backups go) in Finder / Explorer.
  openFolder: (folder) => ipcRenderer.invoke('open-folder', folder),
  /** Share on Local Network, the same switch as the tray's: read it, or turn it on/off. */
  sharing: {
    get: () => ipcRenderer.invoke('sharing-get'),
    set: (enabled) => ipcRenderer.invoke('sharing-set', Boolean(enabled)),
  },
  /**
   * A link from the website (homeworkouthero://…) asking the app to show a page.
   * Only an in-app path is ever passed: the main process builds it, not the link.
   * Returns a function that stops listening.
   */
  /** The daily reminder: show a sample now (Settings → Reminders → Send a test). */
  reminders: {
    test: (time) => ipcRenderer.invoke('reminder-test', String(time || '')),
  },
  onNavigate: (callback) => {
    const handler = (_event, to) => { if (typeof to === 'string' && to.startsWith('/')) callback(to); };
    ipcRenderer.on('navigate', handler);
    return () => ipcRenderer.removeListener('navigate', handler);
  },
});
