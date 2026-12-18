import { useState, useEffect, useRef, useCallback } from 'react';

export const DRAFT_ID_SESSION_KEY = 'pos:draftId';
export const DRAFT_KEY_PREFIX = 'pos:draft:v1:';
export const LEGACY_DRAFT_KEY = 'pos:cart:v1';
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours
export const HEARTBEAT_INTERVAL_MS = 5 * 1000; // 5 seconds
export const HEARTBEAT_STALE_MS = 15 * 1000; // 15 seconds

// Tracks draftIds written or adopted by this JS tab instance (survives SPA navigation,
// but is empty in a freshly duplicated tab).
const ownedDraftIds = new Set();

const DRAFT_CLAIM_CHANNEL_NAME = 'pos:draft-claims';
const TAB_INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
const TAB_STARTED_AT = Date.now();
let activeClaimedDraftId = null;
let claimChannel = null;
let lifecycleListenersAttached = false;
const claimListeners = new Set();

function generateDraftId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function getClaimChannel() {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!claimChannel) {
    try {
      claimChannel = new BroadcastChannel(DRAFT_CLAIM_CHANNEL_NAME);
      claimChannel.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.instanceId === TAB_INSTANCE_ID) return;

        if (msg.type === 'WHO_HAS' && activeClaimedDraftId && msg.draftId === activeClaimedDraftId) {
          claimChannel.postMessage({
            type: 'I_HAVE',
            draftId: activeClaimedDraftId,
            instanceId: TAB_INSTANCE_ID,
            startedAt: TAB_STARTED_AT,
          });
        } else if (msg.type === 'I_HAVE') {
          for (const listener of claimListeners) {
            listener(msg);
          }
        }
      });
    } catch {
      claimChannel = null;
    }
  }
  return claimChannel;
}

function ensureLifecycleListeners() {
  if (lifecycleListenersAttached || typeof window === 'undefined') return;
  lifecycleListenersAttached = true;

  window.addEventListener('pagehide', (event) => {
    if (!event.persisted && activeClaimedDraftId) {
      markDraftUnloaded(activeClaimedDraftId);
    }
  });

  window.addEventListener('pageshow', () => {
    if (activeClaimedDraftId) {
      touchDraftHeartbeat(activeClaimedDraftId);
    }
  });

  getClaimChannel();
}

/**
 * Checks with other open tabs via BroadcastChannel whether `draftId` is already
 * in use (handles duplicating even an empty tab or browsers that clone reload flags).
 * If an older tab owns `draftId`, rotates this tab to a fresh draftId and calls `onRotate`.
 */
export function verifyDraftIdWithOpenTabs(draftId, onRotate) {
  if (!draftId) return () => {};
  ensureLifecycleListeners();
  const channel = getClaimChannel();
  if (!channel) return () => {};

  const handleReply = (msg) => {
    if (msg.draftId !== draftId || msg.draftId !== activeClaimedDraftId) return;
    const otherIsOlder =
      typeof msg.startedAt === 'number'
        ? msg.startedAt < TAB_STARTED_AT ||
          (msg.startedAt === TAB_STARTED_AT && msg.instanceId < TAB_INSTANCE_ID)
        : true;
    if (!otherIsOlder) return;

    const freshId = generateDraftId();
    setTabDraftId(freshId);
    onRotate(freshId);
  };

  claimListeners.add(handleReply);
  try {
    channel.postMessage({
      type: 'WHO_HAS',
      draftId,
      instanceId: TAB_INSTANCE_ID,
      startedAt: TAB_STARTED_AT,
    });
  } catch {
    // Ignore channel errors
  }

  return () => {
    claimListeners.delete(handleReply);
  };
}

export function getDraftKey(draftId) {
  return `${DRAFT_KEY_PREFIX}${draftId}`;
}

export function setTabDraftId(draftId) {
  activeClaimedDraftId = draftId;
  ownedDraftIds.add(draftId);
  ensureLifecycleListeners();
  try {
    window.sessionStorage.setItem(DRAFT_ID_SESSION_KEY, draftId);
  } catch {
    // Ignore sessionStorage errors
  }
}

export function readDraftById(draftId) {
  if (!draftId) return null;
  try {
    const raw = window.localStorage.getItem(getDraftKey(draftId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.value) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeDraftById(draftId, value, savedAt = Date.now()) {
  if (!draftId) return;
  activeClaimedDraftId = draftId;
  ownedDraftIds.add(draftId);
  ensureLifecycleListeners();
  try {
    const now = Date.now();
    window.localStorage.setItem(
      getDraftKey(draftId),
      JSON.stringify({ value, savedAt, heartbeat: now, tabUnloaded: false }),
    );
  } catch {
    // Ignore quota / unavailable storage errors
  }
}

export function deleteDraftById(draftId) {
  if (!draftId) return;
  try {
    window.localStorage.removeItem(getDraftKey(draftId));
  } catch {
    // Ignore storage cleanup errors
  }
}

export function markDraftUnloaded(draftId) {
  if (!draftId) return;
  try {
    const key = getDraftKey(draftId);
    const raw = window.localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    parsed.tabUnloaded = true;
    window.localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    // Ignore storage errors
  }
}

export function touchDraftHeartbeat(draftId) {
  if (!draftId) return;
  try {
    const key = getDraftKey(draftId);
    const raw = window.localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    parsed.heartbeat = Date.now();
    parsed.tabUnloaded = false;
    window.localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Deletes any `pos:draft:v1:*` drafts older than 12 hours (by savedAt) or corrupt,
 * and migrates a valid legacy `pos:cart:v1` entry into a stale orphan draft once
 * before deleting the legacy key.
 */
export function cleanupExpiredAndMigrateLegacy() {
  const now = Date.now();
  try {
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k) keys.push(k);
    }

    for (const key of keys) {
      if (!key.startsWith(DRAFT_KEY_PREFIX)) continue;
      try {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const savedAt = parsed?.savedAt;
        const hasValidItems =
          Array.isArray(parsed?.value?.items) && parsed.value.items.length > 0;
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          typeof savedAt !== 'number' ||
          now - savedAt > DRAFT_MAX_AGE_MS ||
          !hasValidItems
        ) {
          window.localStorage.removeItem(key);
        }
      } catch {
        window.localStorage.removeItem(key);
      }
    }

    // One-time migration of legacy single-key `pos:cart:v1`
    const legacyRaw = window.localStorage.getItem(LEGACY_DRAFT_KEY);
    if (legacyRaw !== null) {
      try {
        const parsed = JSON.parse(legacyRaw);
        const savedAt = typeof parsed?.savedAt === 'number' ? parsed.savedAt : now;
        const value =
          parsed && typeof parsed === 'object' && 'value' in parsed
            ? parsed.value
            : parsed;
        const hasItems = Array.isArray(value?.items) && value.items.length > 0;
        if (hasItems && now - savedAt <= DRAFT_MAX_AGE_MS) {
          const legacyId = `legacy-${generateDraftId()}`;
          window.localStorage.setItem(
            getDraftKey(legacyId),
            JSON.stringify({ value, savedAt, heartbeat: 0 }),
          );
        }
      } catch {
        // Corrupt legacy draft; drop it below
      } finally {
        window.localStorage.removeItem(LEGACY_DRAFT_KEY);
      }
    }
  } catch {
    // Ignore storage unavailability
  }
}

/**
 * Resolves this tab's draftId (and any existing draft belonging to it).
 * Detects duplicated tabs when the stored draftId already has a fresh heartbeat
 * written by another tab instance (not a reload and not owned by this JS session).
 *
 * @returns {{ draftId: string, existingDraft: { value: any, savedAt: number, heartbeat?: number } | null }}
 */
export function initTabDraft() {
  ensureLifecycleListeners();
  cleanupExpiredAndMigrateLegacy();

  const now = Date.now();
  let storedId = null;
  try {
    storedId = window.sessionStorage.getItem(DRAFT_ID_SESSION_KEY);
  } catch {
    storedId = null;
  }

  if (storedId) {
    const existing = readDraftById(storedId);
    if (existing) {
      const hasValidItems =
        Array.isArray(existing.value?.items) && existing.value.items.length > 0;
      const heartbeat = typeof existing.heartbeat === 'number' ? existing.heartbeat : 0;
      const isFresh = now - heartbeat < HEARTBEAT_STALE_MS;
      const isOwnedByThisTab = ownedDraftIds.has(storedId);
      const wasUnloaded = existing.tabUnloaded === true;

      // Duplicated tab safety: cloned sessionStorage points to a live draft whose
      // original tab never unloaded and that this JS tab instance never wrote.
      // (Avoids relying on navigation.type === 'reload', which Chromium clones on Duplicate.)
      if (isFresh && !isOwnedByThisTab && !wasUnloaded) {
        const freshId = generateDraftId();
        setTabDraftId(freshId);
        return { draftId: freshId, existingDraft: null };
      }

      if (hasValidItems) {
        activeClaimedDraftId = storedId;
        ownedDraftIds.add(storedId);
        touchDraftHeartbeat(storedId);
        return { draftId: storedId, existingDraft: existing };
      }

      deleteDraftById(storedId);
    }

    activeClaimedDraftId = storedId;
    ownedDraftIds.add(storedId);
    return { draftId: storedId, existingDraft: null };
  }

  const newId = generateDraftId();
  setTabDraftId(newId);
  return { draftId: newId, existingDraft: null };
}

/**
 * Scans localStorage for stale `pos:draft:v1:*` drafts (>15s since heartbeat)
 * excluding `excludeDraftId`. Returns newest-first by `savedAt`.
 * Never touches drafts with a fresh heartbeat (<15s).
 */
export function findOrphanDrafts(excludeDraftId) {
  const now = Date.now();
  const excludeKey = excludeDraftId ? getDraftKey(excludeDraftId) : null;
  const orphans = [];

  try {
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k) keys.push(k);
    }

    for (const key of keys) {
      if (!key.startsWith(DRAFT_KEY_PREFIX) || key === excludeKey) continue;
      try {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') continue;

        const heartbeat = typeof parsed.heartbeat === 'number' ? parsed.heartbeat : 0;
        if (now - heartbeat < HEARTBEAT_STALE_MS) {
          // Fresh heartbeat: belongs to another open tab. Never show or touch it.
          continue;
        }

        const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;
        if (now - savedAt > DRAFT_MAX_AGE_MS) {
          continue;
        }

        const items = parsed.value?.items;
        if (!Array.isArray(items) || items.length === 0) continue;

        const orphanId = key.slice(DRAFT_KEY_PREFIX.length);
        orphans.push({
          draftId: orphanId,
          value: parsed.value,
          savedAt,
          heartbeat,
          itemCount: items.length,
        });
      } catch {
        // Skip unreadable entry
      }
    }
  } catch {
    // Ignore storage unavailability
  }

  orphans.sort((a, b) => b.savedAt - a.savedAt);
  return orphans;
}

/**
 * Reusable state hook backed by localStorage with optional expiry (TTL).
 * Falls back to `initial` if storage is unavailable, corrupt, or expired.
 *
 * @template T
 * @param {string} key - Versioned localStorage key
 * @param {T | (() => T)} initial - Initial value or lazy initializer function
 * @param {number} [maxAgeMs] - Optional max age in milliseconds; older entries are discarded
 * @returns {[T, import('react').Dispatch<import('react').SetStateAction<T>>, () => void]}
 */
export function usePersistentState(key, initial, maxAgeMs) {
  const [initMeta] = useState(() => {
    const initialValue = typeof initial === 'function' ? initial() : initial;
    const initialJson = JSON.stringify(initialValue);

    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        return { initialValue, initialJson, value: initialValue, loadedJson: null };
      }

      const parsed = JSON.parse(raw);

      if (
        parsed &&
        typeof parsed === 'object' &&
        'value' in parsed &&
        typeof parsed.savedAt === 'number'
      ) {
        if (maxAgeMs != null && Date.now() - parsed.savedAt > maxAgeMs) {
          window.localStorage.removeItem(key);
          return { initialValue, initialJson, value: initialValue, loadedJson: null };
        }
        return {
          initialValue,
          initialJson,
          value: parsed.value,
          loadedJson: JSON.stringify(parsed.value),
        };
      }

      if (maxAgeMs != null) {
        window.localStorage.removeItem(key);
        return { initialValue, initialJson, value: initialValue, loadedJson: null };
      }

      return {
        initialValue,
        initialJson,
        value: parsed,
        loadedJson: JSON.stringify(parsed),
      };
    } catch {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Ignore storage cleanup errors
      }
      return { initialValue, initialJson, value: initialValue, loadedJson: null };
    }
  });

  const [state, setState] = useState(initMeta.value);
  const loadedJsonRef = useRef(initMeta.loadedJson);

  useEffect(() => {
    try {
      const currentJson = JSON.stringify(state);

      if (currentJson === initMeta.initialJson) {
        loadedJsonRef.current = null;
        window.localStorage.removeItem(key);
        return;
      }

      if (loadedJsonRef.current !== null && currentJson === loadedJsonRef.current) {
        return;
      }

      loadedJsonRef.current = null;
      window.localStorage.setItem(
        key,
        JSON.stringify({ value: state, savedAt: Date.now() }),
      );
    } catch {
      // Ignore quota / unavailable storage errors
    }
  }, [key, state, initMeta.initialJson]);

  const clear = useCallback(() => {
    loadedJsonRef.current = null;
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage cleanup errors
    }
    setState(initMeta.initialValue);
  }, [key, initMeta.initialValue]);

  return [state, setState, clear];
}

export default usePersistentState;
