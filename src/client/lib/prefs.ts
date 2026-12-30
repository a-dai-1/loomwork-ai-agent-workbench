import type { ThemePreference } from '@shared/appearance';
import { DEFAULT_FONT_SIZE, normalizeFontSize } from '@shared/appearance';
import type { Locale, ReasoningEffort } from '@shared/types';

export interface UiPrefs {
  locale: Locale;
  theme: ThemePreference;
  fontSize: number;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort;
  /** The API connector onboarding guide is opened automatically only once. */
  connectorGuideSeen: boolean;
}

const DB_NAME = 'workloom-preferences';
const STORE_NAME = 'preferences';
const RECORD_KEY = 'ui';

function prefersChinese(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (navigator.language || '').toLowerCase().startsWith('zh');
}

function defaults(): UiPrefs {
  return {
    locale: prefersChinese() ? 'zh-CN' : 'en-US',
    theme: 'dark',
    fontSize: DEFAULT_FONT_SIZE,
    reasoningEnabled: false,
    reasoningEffort: 'medium',
    connectorGuideSeen: false,
  };
}

let cache: UiPrefs | null = null;
let loading: Promise<UiPrefs> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function isValidPrefs(value: unknown): value is Partial<UiPrefs> {
  return typeof value === 'object' && value !== null;
}

async function readStoredPrefs(): Promise<Partial<UiPrefs> | null> {
  const database = await openDatabase();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(RECORD_KEY);
      request.onsuccess = () => resolve(isValidPrefs(request.result) ? request.result : null);
      request.onerror = () => resolve(null);
      transaction.oncomplete = () => database.close();
      transaction.onabort = () => {
        database.close();
        resolve(null);
      };
    } catch {
      database.close();
      resolve(null);
    }
  });
}

function normalizePrefs(stored: Partial<UiPrefs> | null): UiPrefs {
  const base = defaults();
  if (!stored) return base;
  const locale: Locale =
    stored.locale === 'zh-CN' || stored.locale === 'en-US' ? stored.locale : base.locale;
  const theme: ThemePreference =
    stored.theme === 'light' || stored.theme === 'dark' ? stored.theme : base.theme;
  const reasoningEffort: ReasoningEffort =
    stored.reasoningEffort === 'low' ||
    stored.reasoningEffort === 'medium' ||
    stored.reasoningEffort === 'high'
      ? stored.reasoningEffort
      : base.reasoningEffort;
  return {
    locale,
    theme,
    fontSize: normalizeFontSize(stored.fontSize ?? base.fontSize),
    reasoningEnabled:
      typeof stored.reasoningEnabled === 'boolean'
        ? stored.reasoningEnabled
        : base.reasoningEnabled,
    reasoningEffort,
    connectorGuideSeen:
      typeof stored.connectorGuideSeen === 'boolean'
        ? stored.connectorGuideSeen
        : base.connectorGuideSeen,
  };
}

export async function getUiPrefs(): Promise<UiPrefs> {
  if (cache) return cache;
  if (!loading) {
    loading = readStoredPrefs()
      .then((stored) => {
        cache = normalizePrefs(stored);
        return cache;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

export async function updateUiPrefs(patch: Partial<UiPrefs>): Promise<UiPrefs> {
  const next = normalizePrefs({ ...(await getUiPrefs()), ...patch });
  cache = next;
  const database = await openDatabase();
  if (!database) return next;
  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(next, RECORD_KEY);
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        database.close();
        resolve();
      };
      transaction.onabort = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
  return next;
}
