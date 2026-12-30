import { contextBridge } from 'electron';

/**
 * Minimal desktop bridge. All application data flows through the same-origin
 * local HTTP service; this bridge only exposes static runtime information.
 */
contextBridge.exposeInMainWorld(
  'loomworkDesktop',
  Object.freeze({
    isElectron: true,
    platform: process.platform,
    versions: Object.freeze({
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    }),
  }),
);
