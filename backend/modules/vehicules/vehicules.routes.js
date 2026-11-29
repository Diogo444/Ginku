import { Router } from 'express'
import { legacyFetchError } from '../../core/error.middleware.js'

export function createVehiculesRouter({ getVehicleDetails, getRealtimeVehicleDetails }) {
  const router = Router()

  function detailsHandler(getDetails) {
    return async (req, res) => {
      res.json(await getDetails(req.params.num))
    }
  }

  router.get('/detailsVehicule/:num', legacyFetchError, detailsHandler(getVehicleDetails))
  router.get('/detailsVehiculeTempsReel/:num', legacyFetchError, detailsHandler(getRealtimeVehicleDetails))
  return router
}
