import { cacheKey } from '../../core/cache.js'

export function createVehiculesService({ ginko, fetchWithCache, staticTtlMs, realtimeTtlMs }) {
  function getDetails(operation, path, num, ttlMs) {
    return fetchWithCache(cacheKey(operation, num), async () => {
      return await ginko.getObjects(path, { num }, { allowMissingEnvelope: true }) ?? null
    }, ttlMs)
  }

  return {
    getVehicleDetails: (num) => getDetails('detailsVehicule', '/DR/getDetailsVehicule.do', num, staticTtlMs),
    getRealtimeVehicleDetails: (num) => getDetails('detailsVehiculeTempsReel', '/TR/getDetailsVehicule.do', num, realtimeTtlMs),
  }
}
