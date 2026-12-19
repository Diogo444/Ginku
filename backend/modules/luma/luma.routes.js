import express from 'express'
import { HttpError } from '../../core/http-error.js'

/** POST /api/luma reçoit { message, contextId?, actionResults?, appearance? }
 * et renvoie { reply, actions?, contextId? }. contextId: null démarre une conversation.
 */
export function createLumaRouter(luma) {
  const router = express.Router()

  router.post('/', express.json({ limit: '8kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!req.is('application/json')) throw new HttpError(415, 'Contenu JSON requis.')
    res.json(await luma.ask(req.body?.message, req.body?.contextId, req.body?.actionResults, req.body?.appearance))
  })

  router.use((error, _req, res, next) => {
    if (error.status === 429) res.set('Retry-After', '60')
    if (!(error instanceof HttpError) && [400, 413, 415].includes(error.status)) {
      return next(new HttpError(error.status, 'Corps JSON invalide ou trop volumineux.'))
    }
    return next(error)
  })
  return router
}
