export function createApiResponseCache(maxEntries = 100) {
  const entries = new Map();

  return {
    get(key, now = Date.now()) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= now) {
        entries.delete(key);
        return null;
      }

      entries.delete(key);
      entries.set(key, entry);
      return entry;
    },
    set(key, entry) {
      entries.delete(key);
      entries.set(key, entry);
      while (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value);
      }
    },
    clear() {
      entries.clear();
    }
  };
}
