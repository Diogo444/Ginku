import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../../app.js'
import { createGinkoClient } from '../../clients/ginko.js'
import { parseEnvironment } from '../../config/env.js'

export const fakeKey = 'cle-ginko-fictive'

export async function startBackend(t, cacheEnv = {}, gemini) {
  const config = parseEnvironment({ APIKEY: fakeKey, ...cacheEnv })
  const calls = []
  const errors = t.mock.fn()
  const logger = { info() {}, error: errors }
  const upstream = {
    respond() { throw new Error('Réponse Ginko de test manquante') },
  }
  const ginko = createGinkoClient({
    apiKey: fakeKey,
    logger,
    adapter: async ({ url, params, method, timeout }) => {
      const { apiKey, ...query } = params
      assert.equal(apiKey, fakeKey)
      assert.equal(method, 'get')
      assert.equal(timeout, 8000)
      calls.push({ url, query })
      return { status: 200, data: { objets: await upstream.respond(url, query) } }
    },
  })

  const { app } = await createApp(config, { ginko, gemini, logger })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
    server.closeAllConnections()
  }))
  await once(server, 'listening')

  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  return {
    upstream,
    calls,
    errors,
    server,
    advance(ms) { now += ms },
    request(path, options) {
      return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        signal: AbortSignal.timeout(3000),
        ...options,
      })
    },
  }
}
