import assert from "node:assert/strict";
import test from "node:test";
import { createApiResponseCache } from "../src/utils/apiResponseCache.js";

test("expires cached responses at their expiration time", () => {
  const cache = createApiResponseCache();
  const entry = { response: { data: ["products"] }, expiresAt: 100 };
  cache.set("products", entry);

  assert.equal(cache.get("products", 99), entry);
  assert.equal(cache.get("products", 100), null);
});

test("evicts least recently used entries when the cache is full", () => {
  const cache = createApiResponseCache(2);
  cache.set("first", { expiresAt: 100 });
  cache.set("second", { expiresAt: 100 });
  cache.get("first", 1);
  cache.set("third", { expiresAt: 100 });

  assert.notEqual(cache.get("first", 1), null);
  assert.equal(cache.get("second", 1), null);
  assert.notEqual(cache.get("third", 1), null);
});

test("clears cached responses on request", () => {
  const cache = createApiResponseCache();
  cache.set("products", { expiresAt: 100 });

  cache.clear();

  assert.equal(cache.get("products", 1), null);
});
