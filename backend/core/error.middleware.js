import { GinkoError } from '../clients/ginko.js'
import { HttpError } from './http-error.js'

/** Déclare le contrat de repli des routes qui ont déjà des consommateurs. */
export function useErrorResponse(status, message, format = 'json') {
  const response = { status, message, format }
  return (_req, res, next) => {
    res.locals.errorResponse = response
    next()
  }
}

export const legacyFetchError = useErrorResponse(500, 'Error fetching data', 'text')
export const upstreamFetchError = useErrorResponse(502, 'Error fetching data')

export function createErrorHandler({ logger = console } = {}) {
  return function handleError(error, req, res, next) {
    if (res.headersSent) {
      // Express ferme la réponse commencée. Lui transmettre une erreur sans données sensibles.
      return next(new Error('Échec après le début de la réponse HTTP'))
    }

    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message })

    // Express utilise URIError pour les paramètres de chemin mal encodés.
    if (error instanceof URIError && error.status === 400) return res.status(400).send('Bad Request')

    const upstream = error instanceof GinkoError
    const { status, message, format } = res.locals.errorResponse ?? (upstream
      ? { status: 502, message: 'Upstream fetch failed' }
      : { status: 500, message: 'Internal server error' })

    // Le client Ginko journalise déjà l’échec une fois par appel amont, même si le cache le partage.
    if (!upstream) {
      const route = typeof req.route?.path === 'string' ? req.route.path : null
      logger.error('[http] Erreur de traitement', { code: 'INTERNAL_ERROR', status, route })
    }
    if (format === 'text') return res.status(status).send(message)
    return res.status(status).json({ error: message })
  }
}
