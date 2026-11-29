import assert from 'node:assert/strict'
import { Server } from 'node:net'
import test from 'node:test'
import { parseEnvironment } from '../../config/env.js'

test('importer et construire les applications ne démarre ni écoute ni gestionnaire de signaux', async (t) => {
  t.mock.method(Server.prototype, 'listen', () => assert.fail('écoute réseau inattendue'))
  const sigint = process.listeners('SIGINT')
  const sigterm = process.listeners('SIGTERM')
  const { createApp } = await import('../../app.js')
  const config = parseEnvironment({ APIKEY: 'cle-fictive' })
  const options = { logger: { info() {} } }

  const [first, second] = await Promise.all([createApp(config, options), createApp(config, options)])
  assert.equal(typeof first.app, 'function')
  assert.notEqual(first.app, second.app)
  assert.equal(first.watcher, null)
  assert.deepEqual(process.listeners('SIGINT'), sigint)
  assert.deepEqual(process.listeners('SIGTERM'), sigterm)
})
