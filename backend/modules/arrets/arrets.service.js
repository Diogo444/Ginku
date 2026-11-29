import { cacheKey } from '../../core/cache.js'

export function createArretsService({ ginko, fetchWithCache, staticTtlMs, nearbyTtlMs }) {
  function getAllStops() {
    return fetchWithCache(cacheKey('search'), async () => {
      const objects = await ginko.getObjects('/DR/getArrets.do', {}, { allowMissingEnvelope: true })
      return Array.isArray(objects) ? objects : []
    }, staticTtlMs)
  }

  function getNearbyStops(latitude, longitude) {
    const key = cacheKey('getArretsProches', latitude.toFixed(3), longitude.toFixed(3))
    return fetchWithCache(key, async () => {
      const objects = await ginko.getObjects('/DR/getArretsProches.do', { latitude, longitude }, { allowMissingEnvelope: true })
      return Array.isArray(objects) ? objects : []
    }, nearbyTtlMs)
  }

  return { getAllStops, getNearbyStops }
}
