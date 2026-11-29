import { cacheKey } from '../../core/cache.js'

export function createHorairesService({ ginko, fetchWithCache, realtimeTtlMs }) {
  function getArrivalsByName(nom) {
    return fetchWithCache(cacheKey('getTempsLieu', nom), () => ginko.getArrivals({ nom }), realtimeTtlMs)
  }

  function getArrivalsByStop(idArret) {
    return fetchWithCache(cacheKey('getTempsArret', idArret), async () => {
      return await ginko.getArrivals({ idArret }, { allowMissingEnvelope: true }) ?? null
    }, realtimeTtlMs)
  }

  async function getPassagesByName(nom) {
    const data = await getArrivalsByName(nom)
    return data?.listeTemps
  }

  return { getArrivalsByName, getArrivalsByStop, getPassagesByName }
}
