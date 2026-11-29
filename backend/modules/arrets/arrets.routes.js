import { Router } from 'express'
import { legacyFetchError, upstreamFetchError } from '../../core/error.middleware.js'
import { HttpError } from '../../core/http-error.js'
import { parseCoordinate } from '../../utils/coordinates.js'

export function createArretsRouter({ getAllStops, getNearbyStops }) {
  const router = Router()

  router.get('/search', legacyFetchError, async (_req, res) => {
    res.json(await getAllStops())
  })

  router.get('/getArretsProches', upstreamFetchError, async (req, res) => {
    const latitude = parseCoordinate(req.query.latitude, 90)
    const longitude = parseCoordinate(req.query.longitude, 180)
    if (latitude == null || longitude == null) {
      throw new HttpError(400, 'Latitude entre -90 et 90 et longitude entre -180 et 180 requises')
    }

    res.json(await getNearbyStops(latitude, longitude))
  })

  return router
}
