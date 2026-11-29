function positiveInteger(env, name, fallback) {
  const value = env[name]?.trim()
  if (!value) return fallback
  const parsed = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} doit être un entier positif`)
  }
  return parsed
}

/** Durées en millisecondes. Les valeurs vides utilisent les réglages par défaut. */
export function parseCacheConfig(env) {
  return {
    defaultTtlMs: positiveInteger(env, 'CACHE_TTL_DEFAULT_MS', 60_000),
    realtimeTtlMs: positiveInteger(env, 'CACHE_TTL_REALTIME_MS', 15_000),
    nearbyTtlMs: positiveInteger(env, 'CACHE_TTL_NEARBY_MS', 30_000),
    staticTtlMs: positiveInteger(env, 'CACHE_TTL_STATIC_MS', 86_400_000),
    maxEntries: positiveInteger(env, 'CACHE_MAX_ENTRIES', 2048),
    sweepIntervalMs: positiveInteger(env, 'CACHE_SWEEP_INTERVAL_MS', 30_000),
  }
}
