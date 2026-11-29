/** Compose une clé à partir d’un nom d’opération et de paramètres scalaires ordonnés. */
export function cacheKey(operation, ...params) {
  return JSON.stringify([operation, ...params.map(String)])
}

/**
 * Cache en mémoire à TTL compté dès la fin du chargement. Les lectures réussies
 * actualisent l’ordre d’éviction, et les appels d’une même clé partagent le chargement.
 * Un rejet ou une valeur undefined n’est pas conservé. Les valeurs null et [] le sont.
 */
export function createCache({ defaultTtlMs, maxEntries, sweepIntervalMs, now = () => Date.now() }) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError('maxEntries doit être un entier positif')
  }
  if (!Number.isFinite(sweepIntervalMs) || sweepIntervalMs <= 0) {
    throw new RangeError('sweepIntervalMs doit être une durée positive')
  }

  const entries = new Map()
  const inflight = new Map()
  let nextSweep = -Infinity

  function sweepIfDue(time) {
    // Purger pendant l’activité du serveur évite un timer à gérer à l’arrêt.
    if (time < nextSweep) return
    nextSweep = time + sweepIntervalMs
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= time) entries.delete(key)
    }
  }

  return async function fetchWithCache(key, fetcher, ttlMs = defaultTtlMs) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError('ttlMs doit être une durée positive')
    }

    const time = now()
    sweepIfDue(time)
    const cached = entries.get(key)
    if (cached) {
      entries.delete(key)
      if (cached.expiresAt > time) {
        entries.set(key, cached)
        return cached.data
      }
    }

    if (inflight.has(key)) return inflight.get(key)

    const request = Promise.resolve()
      .then(fetcher)
      .then((data) => {
        if (data === undefined) return data
        const completedAt = now()
        sweepIfDue(completedAt)
        if (entries.size >= maxEntries) entries.delete(entries.keys().next().value)
        entries.set(key, { data, expiresAt: completedAt + ttlMs })
        return data
      })
      .finally(() => inflight.delete(key))

    inflight.set(key, request)
    return request
  }
}
