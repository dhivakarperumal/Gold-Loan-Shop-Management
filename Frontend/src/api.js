import axios from "axios";
import { createApiResponseCache } from "./utils/apiResponseCache.js";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL
});

const responseCache = createApiResponseCache();
let cacheGeneration = 0;
const MUTATION_METHODS = new Set(["post", "put", "patch", "delete"]);

const getHeader = (headers, name) => (
  headers?.get?.(name) || headers?.[name] || headers?.[name.toLowerCase()] || ""
);

export const clearApiResponseCache = () => {
  cacheGeneration += 1;
  responseCache.clear();
};

const cloneResponseData = (data) => {
  if (data === null || typeof data !== "object") return data;
  if (typeof structuredClone === "function") return structuredClone(data);
  return JSON.parse(JSON.stringify(data));
};

const canCacheResponse = (config) => (
  (config.method || "get").toLowerCase() === "get"
  && (!config.responseType || config.responseType === "json")
  && !config.skipResponseCache
  && !/\bno-cache\b|\bno-store\b/i.test(getHeader(config.headers, "Cache-Control"))
);

api.interceptors.request.use((config) => {
  const method = (config.method || "get").toLowerCase();
  if (MUTATION_METHODS.has(method)) {
    clearApiResponseCache();
    return config;
  }
  if (!canCacheResponse(config)) return config;

  const token = localStorage.getItem("token") || "public";
  const key = `${token}:${api.getUri(config)}`;
  const cached = responseCache.get(key);
  if (cached) {
    config.fromResponseCache = true;
    config.adapter = async (cachedConfig) => ({
      ...cached.response,
      data: cloneResponseData(cached.response.data),
      config: cachedConfig,
      request: null
    });
  } else {
    config.responseCacheKey = key;
    config.responseCacheGeneration = cacheGeneration;
  }
  return config;
});

api.interceptors.response.use((response) => {
  const config = response.config;
  const method = (config.method || "get").toLowerCase();
  if (MUTATION_METHODS.has(method)) {
    clearApiResponseCache();
  } else if (
    canCacheResponse(config)
    && !config.fromResponseCache
    && config.responseCacheKey
    && config.responseCacheGeneration === cacheGeneration
    && !/\bno-cache\b|\bno-store\b/i.test(getHeader(response.headers, "Cache-Control"))
  ) {
    const authenticated = Boolean(localStorage.getItem("token"));
    const ttl = authenticated ? 10_000 : 30_000;
    responseCache.set(config.responseCacheKey, {
      response: { ...response, data: cloneResponseData(response.data) },
      expiresAt: Date.now() + ttl
    });
  }
  return response;
});

export const getPrivateFile = (reference, config) => {
  const apiPath = reference.startsWith("/api/") ? reference.slice(4) : reference;
  return api.get(apiPath, config);
};

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default api;