import { cacheKey } from '../../core/cache.js'

export function createLignesService({ ginko, fetchWithCache }) {
  function getLines() {
    return fetchWithCache(cacheKey('getLingnes'), () => ginko.getObjects('/DR/getLignes.do'))
  }

  function getServingLines(idArret) {
    return fetchWithCache(cacheKey('getVariantesDesservantArret', idArret),
      () => ginko.getObjects('/DR/getVariantesDesservantArret.do', { idArret }))
  }

  function getVariantStops(idLigne, idVariante) {
    return fetchWithCache(cacheKey('getArretFromLigne', idLigne, idVariante),
      () => ginko.getObjects('/DR/getDetailsVariante.do', { idLigne, idVariante }))
  }

  function getLineStatuses() {
    return fetchWithCache(cacheKey('etatLignes'), async () => {
      const objects = await ginko.getObjects('/TR/getEtatLignes.do', {}, { allowMissingEnvelope: true })
      // Une réponse mal formée ne doit pas empêcher un nouvel essai.
      return Array.isArray(objects) ? objects : undefined
    })
  }

  function getLineMessages(idLigne) {
    return fetchWithCache(cacheKey('messages', idLigne), async () => {
      return await ginko.getObjects('/TR/getMessages.do', { idLignes: idLigne }) ?? []
    })
  }

  return {
    getLines,
    getServingLines,
    getVariantStops,
    getLineStatuses,
    getLineMessages,
  }
}
