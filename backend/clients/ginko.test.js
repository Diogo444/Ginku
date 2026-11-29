import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import axios from 'axios'
import { createGinkoClient } from './ginko.js'

test('client Ginko : délai par défaut et interruption effective d’un appel bloqué', async (t) => {
  const server = createServer(() => {})
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const create = axios.create
  const mockedCreate = t.mock.method(axios, 'create', (config) => {
    t.after(() => {
      config.httpAgent.destroy()
      config.httpsAgent.destroy()
    })
    return create({ ...config, baseURL: `http://127.0.0.1:${server.address().port}`, timeout: 50, proxy: false })
  })
  const client = createGinkoClient({ apiKey: 'cle-fictive', logger: { error() {} } })
  const [config] = mockedCreate.mock.calls[0].arguments
  assert.equal(config.timeout, 8000)
  assert.equal(config.baseURL, 'https://api.ginko.voyage')
  assert.equal(config.httpAgent.keepAlive, true)
  assert.equal(config.httpsAgent.keepAlive, true)
  await assert.rejects(client.getObjects('/DR/getArrets.do'), { code: 'ECONNABORTED', status: null })
})

test('le client centralise les paramètres et transmet objets sans les transformer', async (t) => {
  const payload = { listeTemps: [], extra: true }
  const get = t.mock.fn(async () => ({ data: { objets: payload } }))
  t.mock.method(axios, 'create', () => ({ get }))
  const client = createGinkoClient({ apiKey: 'cle-fictive' })
  assert.strictEqual(await client.getArrivals({ nom: 'École', apiKey: 'autre', nb: 99 }), payload)
  assert.deepEqual(get.mock.calls[0].arguments, [
    '/TR/getTempsLieu.do', { params: { nom: 'École', apiKey: 'cle-fictive', nb: 3 } },
  ])
  const invalidPath = 'https://example.test/DR/getArrets.do'
  await assert.rejects(client.getObjects(invalidPath), { message: 'Chemin Ginko invalide' })
  assert.equal(get.mock.callCount(), 1)
})

test('le client distingue valeur nulle, objets absent et enveloppe absente', async (t) => {
  const get = t.mock.fn(async () => ({ data: { objets: null } }))
  t.mock.method(axios, 'create', () => ({ get }))
  const { getObjects } = createGinkoClient({ apiKey: 'cle-fictive' })
  assert.equal(await getObjects('/DR/getArrets.do'), null)
  get.mock.mockImplementation(async () => ({ data: {} }))
  assert.equal(await getObjects('/DR/getArrets.do'), undefined)
  get.mock.mockImplementation(async () => ({ data: null }))
  assert.equal(await getObjects('/DR/getArrets.do', {}, { allowMissingEnvelope: true }), undefined)
  await assert.rejects(getObjects('/DR/getArrets.do'), { message: 'Enveloppe Ginko absente' })
})

test('erreur et journal Ginko : seules les métadonnées sûres sont conservées', async (t) => {
  const original = Object.assign(new Error('secret-api-key'), {
    code: 'ERR_BAD_RESPONSE',
    config: { params: { apiKey: 'secret-api-key' } },
    response: { status: 502, data: 'secret-api-key' },
  })
  const get = t.mock.fn(async () => { throw original })
  t.mock.method(axios, 'create', () => ({ get }))
  const logger = { error: t.mock.fn() }
  const client = createGinkoClient({ apiKey: 'secret-api-key', logger })
  await assert.rejects(client.getObjects('/DR/getArrets.do'), (error) => {
    assert.equal(error.code, 'ERR_BAD_RESPONSE')
    assert.equal(error.status, 502)
    assert.equal(error.cause, undefined)
    assert.equal(error.config, undefined)
    assert.equal(error.response, undefined)
    assert.doesNotMatch(error.stack, /secret-api-key/)
    return true
  })
  assert.deepEqual(logger.error.mock.calls.map(({ arguments: args }) => args), [
    ['[ginko] /DR/getArrets.do', { code: 'ERR_BAD_RESPONSE', status: 502 }],
  ])

  original.code = 'secret-api-key'
  await assert.rejects(client.getObjects('/DR/getArrets.do'), { code: 'UPSTREAM_ERROR', status: 502 })
  assert.doesNotMatch(JSON.stringify(logger.error.mock.calls.map(({ arguments: args }) => args)), /secret-api-key/)
})
