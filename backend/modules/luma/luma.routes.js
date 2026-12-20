import express from 'express'
import { HttpError } from '../../core/http-error.js'

/** POST /api/luma reçoit { message, contextId?, actionResults?, appearance? }
 * et renvoie { reply, actions?, contextId? } en JSON, ou en Server-Sent Events
 * (événements delta, done, error) lorsque l’en-tête Accept inclut text/event-stream.
 */
export function createLumaRouter(luma) {
  const router = express.Router()

  router.post('/', express.json({ limit: '8kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!req.is('application/json')) throw new HttpError(415, 'Contenu JSON requis.')
    const { message, contextId, actionResults, appearance } = req.body ?? {}

    if (!/\btext\/event-stream\b/i.test(req.get('accept') ?? '')) {
      res.json(await luma.ask(message, contextId, actionResults, appearance))
      return
    }

    const abortController = new AbortController()
    let streamStarted = false
    const onClose = () => {
      if (!res.writableEnded) abortController.abort()
    }
    res.on('close', onClose)

    function ensureStreamHeaders() {
      if (streamStarted || res.writableEnded) return
      streamStarted = true
      res.status(200)
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders()
    }

    function sendEvent(name, payload) {
      if (res.writableEnded || abortController.signal.aborted) return
      ensureStreamHeaders()
      res.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`)
    }

    try {
      const response = await luma.askStream(message, contextId, actionResults, appearance, {
        signal: abortController.signal,
        onDelta: (text) => sendEvent('delta', { text }),
      })
      if (!response || res.writableEnded || abortController.signal.aborted) return
      sendEvent('done', response)
      res.end()
    } catch (error) {
      if (!streamStarted) throw error
      if (!res.writableEnded && !abortController.signal.aborted) {
        const status = error instanceof HttpError ? error.status : 502
        const messageText = error instanceof HttpError ? error.message : 'Luma est temporairement indisponible.'
        sendEvent('error', { status, error: messageText })
        res.end()
      }
    } finally {
      res.off('close', onClose)
    }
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
