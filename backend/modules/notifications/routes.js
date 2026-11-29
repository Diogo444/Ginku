import express from 'express'
import { useErrorResponse } from '../../core/error.middleware.js'
import { HttpError } from '../../core/http-error.js'

const notificationFailure = useErrorResponse(500, 'Erreur du service de notifications')

export function createNotificationRouter({ store, publicKey, origins }) {
  const router = express.Router()
  const requests = new Map()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(notificationFailure)
  router.get('/config', (_req, res) => res.json({ enabled: Boolean(store), publicKey: store ? publicKey : null }))
  router.use((req, res, next) => {
    if (!store) throw new HttpError(503, 'Les notifications Web ne sont pas configurées sur le serveur')
    if (!origins.has(req.get('Origin'))) throw new HttpError(403, 'Origine non autorisée')
    // Limite également la mémoire de ce compteur ; aucun proxy n'est implicitement approuvé.
    const now = Date.now()
    for (const [ip, value] of requests) if (value.until < now) requests.delete(ip)
    const value = requests.get(req.ip) || { count: 0, until: now + 60000 }
    if (++value.count > 60 || requests.size >= 10000) {
      res.set('Retry-After', '60')
      throw new HttpError(429, 'Trop de demandes, réessayez dans une minute')
    }
    requests.set(req.ip, value)
    next()
  })
  router.use(express.json({ limit: '32kb' }))
  router.put('/subscriptions', async (req, res) => {
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Corps JSON requis')
    const credentials = await store.save({ ...body, token: req.get('Authorization')?.replace(/^Bearer /, '') })
    res.json(credentials)
  })
  router.delete('/subscriptions/:id', async (req, res) => {
    await store.remove(req.params.id, req.get('Authorization')?.replace(/^Bearer /, ''))
    res.sendStatus(204)
  })
  router.use((error, _req, _res, next) => {
    // Adapter les erreurs de parsing et de décodage au contrat historique du routeur.
    if (!(error instanceof HttpError) && [400, 413, 415].includes(error?.status)) {
      return next(new HttpError(error.status, 'Corps JSON invalide ou trop volumineux'))
    }
    return next(error)
  })
  return router
}
