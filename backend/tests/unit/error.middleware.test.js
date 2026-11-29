import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { GinkoError } from '../../clients/ginko.js'
import { createErrorHandler, legacyFetchError } from '../../core/error.middleware.js'
import { HttpError } from '../../core/http-error.js'

test('le middleware distingue une ressource introuvable, un échec amont et une erreur interne', async (t) => {
  const logger = { error: t.mock.fn() }
  const app = express()
  app.set('env', 'development')
  app.get('/missing', async () => { throw new HttpError(404, 'Ressource introuvable') })
  app.get('/upstream', async () => { throw new GinkoError('ECONNRESET', null) })
  app.get('/internal/:id', async () => { throw Object.assign(new Error('valeur-confidentielle'), { status: 403 }) })
  app.get('/legacy', legacyFetchError, async () => { throw new GinkoError('ERR_BAD_RESPONSE', 503) })
  app.use(createErrorHandler({ logger }))

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', (error) => error ? reject(error) : resolve(listener))
  })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`

  for (const [path, status, error] of [
    ['/missing', 404, 'Ressource introuvable'],
    ['/upstream', 502, 'Upstream fetch failed'],
    ['/internal/valeur-confidentielle?token=valeur-confidentielle', 500, 'Internal server error'],
  ]) {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(3000) })
    assert.equal(response.status, status)
    assert.deepEqual(await response.json(), { error })
  }
  const legacy = await fetch(`${base}/legacy`, { signal: AbortSignal.timeout(3000) })
  assert.equal(legacy.status, 500)
  assert.match(legacy.headers.get('content-type'), /^text\/html\b/)
  assert.equal(await legacy.text(), 'Error fetching data')

  assert.deepEqual(logger.error.mock.calls.map(({ arguments: args }) => args), [
    ['[http] Erreur de traitement', { code: 'INTERNAL_ERROR', status: 500, route: '/internal/:id' }],
  ])
})

test('une réponse commencée est déléguée à Express avec une erreur expurgée', (t) => {
  const handler = createErrorHandler()
  const next = t.mock.fn()
  handler(new Error('valeur-confidentielle'), {}, { headersSent: true }, next)
  assert.equal(next.mock.callCount(), 1)
  const [forwarded] = next.mock.calls[0].arguments
  assert.ok(forwarded instanceof Error)
  assert.doesNotMatch(forwarded.stack, /valeur-confidentielle/)
})
