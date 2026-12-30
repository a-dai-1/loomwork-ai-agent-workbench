/// <reference types="vite/client" />

interface Window {
  loomworkDesktop?: {
    isElectron: boolean;
    platform: string;
    versions: {
      electron: string;
      chrome: string;
      node: string;
    };
  };
}
