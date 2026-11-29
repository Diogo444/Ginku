import { Router } from 'express'
import { legacyFetchError, upstreamFetchError, useErrorResponse } from '../../core/error.middleware.js'
import { HttpError } from '../../core/http-error.js'

const lineStatusError = useErrorResponse(502, 'Upstream fetch failed')

export function createLignesRouter(service) {
  const router = Router()

  // Conserver la faute historique pour les clients existants.
  router.get('/getLingnes', legacyFetchError, async (_req, res) => {
    res.json(await service.getLines())
  })

  router.get('/getArretFromLigne/:idLigne/:idVariante', legacyFetchError, async (req, res) => {
    const { idLigne, idVariante } = req.params
    res.json(await service.getVariantStops(idLigne, idVariante))
  })

  router.get('/getVariantesDesservantArret/:idArret', legacyFetchError, async (req, res) => {
    res.json(await service.getServingLines(req.params.idArret))
  })

  router.get('/etatLignes', lineStatusError, async (_req, res) => {
    const data = await service.getLineStatuses()
    if (!Array.isArray(data)) throw new HttpError(502, 'Malformed upstream response')
    res.json(data)
  })

  router.get('/messages/:idLigne', upstreamFetchError, async (req, res) => {
    const idLigne = String(req.params.idLigne || '').trim()
    if (!idLigne) throw new HttpError(400, 'Paramètre idLigne requis')

    res.json(await service.getLineMessages(idLigne))
  })

  return router
}
