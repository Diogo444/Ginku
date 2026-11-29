import { Router } from 'express'
import { legacyFetchError, upstreamFetchError } from '../../core/error.middleware.js'
import { HttpError } from '../../core/http-error.js'

export function createHorairesRouter({ getArrivalsByName, getArrivalsByStop }) {
  const router = Router()

  router.get('/getTempsLieu/:nom', legacyFetchError, async (req, res) => {
    res.json(await getArrivalsByName(req.params.nom))
  })

  router.get('/getTempsArret/:idArret', upstreamFetchError, async (req, res) => {
    const idArret = String(req.params.idArret || '').trim()
    if (!idArret) throw new HttpError(400, 'Paramètre idArret requis')

    res.json(await getArrivalsByStop(idArret))
  })

  return router
}
