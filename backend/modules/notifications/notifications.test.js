import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createECDH } from 'node:crypto'
import express from 'express'
import webPush from 'web-push'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createCache } from '../../core/cache.js'
import { createErrorHandler } from '../../core/error.middleware.js'
import { createHorairesService } from '../horaires/horaires.service.js'
import { initializeWebPush } from './index.js'
import { evaluateArrival } from './arrivals.js'
import { createSubscriptionStore } from './store.js'
import { createPushWatcher } from './watcher.js'
import { createNotificationRouter } from './routes.js'
import { validateSubscription, validateStops } from './validation.js'

const stop = { id: 'gare-t1', nomArret: 'Gare Viotte', idLigne: '1', numLigne: 'T1', destination: 'Hauts du Chazal' }
const passage = (seconds, vehicle = '42') => ({ idLigne: '1', destination: stop.destination, tempsEnSeconde: seconds, numVehicule: vehicle })
const ecdh = createECDH('prime256v1')
ecdh.generateKeys()
const subscription = (suffix = 'one') => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${suffix}`,
  keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
})

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ginku-push-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'subscriptions.json')
  return { path, store: await createSubscriptionStore(path) }
}

test('alertes à 2 et 1 minute, sans doublon pour le même véhicule', () => {
  assert.equal(evaluateArrival(stop, [passage(240)], null).payload, null)
  const first = evaluateArrival(stop, [passage(120)], null)
  assert.match(first.payload.body, /2 min/)
  assert.equal(evaluateArrival(stop, [passage(110)], first.state).payload, null)
  const second = evaluateArrival(stop, [passage(60)], first.state)
  assert.match(second.payload.body, /1 min/)
  assert.equal(evaluateArrival(stop, [passage(0)], second.state).payload, null)
  assert.ok(evaluateArrival(stop, [passage(120, '43')], second.state).payload)
})

test('première observation à moins de 1 minute : une seule alerte', () => {
  const update = evaluateArrival(stop, [passage(30)], null)
  assert.deepEqual(update.state.notified, [2, 1])
  assert.equal(evaluateArrival(stop, [passage(10)], update.state).payload, null)
})

test('ne pas alerter pour une autre direction ou des horaires invalides', () => {
  for (const values of [[], [{ ...passage(60), destination: 'Autre' }], [passage(-1)], [passage('60')]]) {
    assert.equal(evaluateArrival(stop, values, null), null)
  }
})

test('sans numéro de véhicule, distingue un nouveau passage éloigné', () => {
  const first = evaluateArrival(stop, [passage(60, '')], null)
  assert.equal(evaluateArrival(stop, [passage(60, '')], first.state).payload, null)
  const older = { ...first.state, arrivalAt: first.state.arrivalAt - 180000 }
  assert.ok(evaluateArrival(stop, [passage(60, '')], older).payload)
})

test('choisit le prochain passage valide même si les horaires sont désordonnés', () => {
  const values = [null, passage(-1), passage('30'), passage(600, '43'), passage(60), passage(120, '44')]
  const update = evaluateArrival(stop, values, null)
  assert.equal(update.state.vehicle, '42')
  assert.match(update.payload.body, /1 min/)
  assert.equal(evaluateArrival(stop, values.toReversed(), update.state).payload, null)
})

test('refuse endpoints privés, HTTP, fournisseurs inconnus et clés incorrectes', () => {
  for (const endpoint of ['https://127.0.0.1/push', 'http://fcm.googleapis.com/push', 'https://example.com/push', 'https://fcm.googleapis.com:8443/push', 'https://user@fcm.googleapis.com/push']) {
    assert.throws(() => validateSubscription({ ...subscription(), endpoint }), { status: 400 })
  }
  assert.throws(() => validateSubscription({ ...subscription(), keys: { auth: 'x', p256dh: 'x' } }), { status: 400 })
  assert.throws(() => validateSubscription({ ...subscription(), keys: { ...subscription().keys, p256dh: Buffer.alloc(65).toString('base64url') } }), { status: 400 })
  assert.equal(validateSubscription(subscription()).endpoint, subscription().endpoint)
})

test('valide les favoris, borne le nombre et refuse doublons et entrées invalides', () => {
  assert.deepEqual(validateStops([stop]), [{ ...stop, notifyBeforeMinutes: 2, notifyIntervalMinutes: 1 }])
  for (const values of [null, [stop, stop], Array(21).fill(stop), [{ ...stop, nomArret: '' }]]) {
    assert.throws(() => validateStops(values), { status: 400 })
  }
})

test('abonnements et seuils survivent à un redémarrage ; mutations authentifiées', async (t) => {
  const { store, path } = await fixture(t)
  const credentials = await store.save({ subscription: subscription(), stops: [stop] })
  await assert.rejects(store.save({ id: credentials.id, token: 'wrong', subscription: subscription(), stops: [] }), { status: 401 })
  await assert.rejects(store.remove(credentials.id, 'wrong'), { status: 401 })
  await assert.rejects(store.save({ subscription: subscription(), stops: [] }), { status: 409 })
  store.records.get(credentials.id).states[stop.id] = evaluateArrival(stop, [passage(60)], null).state
  await store.persist()
  const restored = await createSubscriptionStore(path)
  assert.deepEqual(restored.records.get(credentials.id).states[stop.id].notified, [2, 1])
  await restored.remove(credentials.id, credentials.token)
  assert.equal((await createSubscriptionStore(path)).records.size, 0)
})

test('supprime les abonnements après 30 jours sans synchronisation', async (t) => {
  const { store, path } = await fixture(t)
  const credentials = await store.save({ subscription: subscription(), stops: [stop] })
  store.records.get(credentials.id).updatedAt = Date.now() - 31 * 86400000
  await store.prune()
  assert.equal((await createSubscriptionStore(path)).records.size, 0)
})

test('un stockage corrompu est signalé sans être écrasé', async (t) => {
  const { path } = await fixture(t)
  await writeFile(path, '{invalid')
  await assert.rejects(createSubscriptionStore(path))
})

test('mutualise les horaires, persiste les seuils et ne renvoie pas au prochain cycle', async (t) => {
  const { store } = await fixture(t)
  await store.save({ subscription: subscription('one'), stops: [stop] })
  await store.save({ subscription: subscription('two'), stops: [stop] })
  let requests = 0
  const sent = []
  const watcher = createPushWatcher({ store, fetchPassages: async () => { requests++; return [passage(120)] }, sendPush: async (...args) => sent.push(args) })
  await watcher.poll()
  assert.equal(requests, 1)
  assert.equal(sent.length, 2)
  assert.equal(sent[0][2].TTL, 30)
  assert.equal(sent[0][2].timeout, 8000)
  await watcher.poll()
  assert.equal(sent.length, 2)
})

test('Web Push relit les abonnements et partage le cache du service des horaires', async (t) => {
  const { path, store } = await fixture(t)
  const watchedSubscription = subscription()
  const credentials = await store.save({ subscription: watchedSubscription, stops: [stop] })

  const getArrivals = t.mock.fn(async () => ({ listeTemps: [passage(120)] }))
  const fetchWithCache = createCache({ defaultTtlMs: 60_000, maxEntries: 10, sweepIntervalMs: 30_000 })
  const horaires = createHorairesService({ ginko: { getArrivals }, fetchWithCache, realtimeTtlMs: 15_000 })
  const send = t.mock.method(webPush, 'sendNotification', async () => {})
  const vapid = { ...webPush.generateVAPIDKeys(), subject: 'mailto:test@example.com' }
  const { watcher } = await initializeWebPush({ vapid, origins: new Set(), storePath: path }, horaires.getPassagesByName)

  await watcher.poll()
  assert.deepEqual(await horaires.getArrivalsByName(stop.nomArret), { listeTemps: [passage(120)] })
  assert.deepEqual(getArrivals.mock.calls.map(({ arguments: args }) => args), [[{ nom: stop.nomArret }]])
  assert.equal(send.mock.callCount(), 1)
  assert.deepEqual(send.mock.calls[0].arguments[0], watchedSubscription)
  assert.deepEqual(send.mock.calls[0].arguments[2].vapidDetails, vapid)
  assert.deepEqual((await createSubscriptionStore(path)).records.get(credentials.id).states[stop.id].notified, [2])
})

test('le watcher démarre une fois, attend son cycle suivant et s’arrête', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const prune = t.mock.fn(async () => {})
  const watcher = createPushWatcher({
    store: { records: new Map(), prune },
    fetchPassages: () => assert.fail('aucun arrêt à consulter'),
    sendPush: () => assert.fail('aucune notification à envoyer'),
  })
  t.after(() => watcher.stop())

  watcher.start()
  watcher.start()
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(prune.mock.callCount(), 1)

  t.mock.timers.tick(14_999)
  await setImmediate()
  assert.equal(prune.mock.callCount(), 1)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(prune.mock.callCount(), 2)

  watcher.stop()
  t.mock.timers.tick(30_000)
  await setImmediate()
  assert.equal(prune.mock.callCount(), 2)
})

test('l’arrêt du watcher attend la fin du cycle déjà lancé', async () => {
  const pruned = Promise.withResolvers()
  const watcher = createPushWatcher({
    store: { records: new Map(), prune: () => pruned.promise },
    fetchPassages: () => assert.fail('aucun arrêt à consulter'),
    sendPush: () => assert.fail('aucune notification à envoyer'),
  })
  const running = watcher.poll()
  const stopped = watcher.stop()
  assert.equal(stopped, running)
  let finished = false
  void stopped.then(() => { finished = true })
  await setImmediate()
  assert.equal(finished, false)
  pruned.resolve()
  await stopped
  assert.equal(finished, true)
  assert.equal(watcher.poll(), undefined)
})

test('réessaie après erreur réseau ; supprime un abonnement push expiré', async (t) => {
  const { store } = await fixture(t)
  await store.save({ subscription: subscription(), stops: [stop] })
  let error = new Error('network')
  let attempts = 0
  const watcher = createPushWatcher({ store, fetchPassages: async () => [passage(60)], sendPush: async () => { attempts++; if (error) throw error }, logger: { warn() {}, error() {} } })
  await watcher.poll()
  error = null
  await watcher.poll()
  assert.equal(attempts, 2)
  store.records.values().next().value.states = {}
  error = Object.assign(new Error('expired'), { statusCode: 410 })
  await watcher.poll()
  assert.equal(store.records.size, 0)
})

test('un arrêt désactivé pendant la requête ne déclenche pas de push', async (t) => {
  const { store } = await fixture(t)
  const credentials = await store.save({ subscription: subscription(), stops: [stop] })
  let sends = 0
  const watcher = createPushWatcher({
    store,
    fetchPassages: async () => {
      await store.save({ ...credentials, subscription: subscription(), stops: [] })
      return [passage(60)]
    },
    sendPush: async () => { sends++ },
  })
  await watcher.poll()
  assert.equal(sends, 0)
})

test('API HTTP : configuration, création, validation, autorisation et suppression', async (t) => {
  const { store } = await fixture(t)
  const app = express()
  const logger = { error: t.mock.fn() }
  app.use('/api/notifications', createNotificationRouter({ store, publicKey: 'test-public-key', origins: new Set(['http://localhost:5173']) }))
  app.use(createErrorHandler({ logger }))
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}/api/notifications`
  const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }
  const config = await fetch(`${base}/config`)
  assert.equal(config.headers.get('cache-control'), 'no-store')
  assert.equal((await config.json()).enabled, true)
  const customStop = { ...stop, notifyBeforeMinutes: 8, notifyIntervalMinutes: 3 }
  const body = JSON.stringify({ subscription: subscription(), stops: [customStop] })
  assert.equal((await fetch(`${base}/subscriptions`, { method: 'PUT', headers: { ...headers, Origin: 'https://evil.example' }, body })).status, 403)
  assert.equal((await fetch(`${base}/subscriptions`, { method: 'PUT', headers, body: '{}' })).status, 400)
  for (const [status, options] of [
    [400, { headers, body: '{"valeur":"contenu-confidentiel",' }],
    [413, { headers, body: JSON.stringify({ value: 'a'.repeat(33 * 1024) }) }],
    [415, { headers: { ...headers, 'Content-Type': 'application/json; charset=iso-8859-1' }, body: '{}' }],
  ]) {
    const invalid = await fetch(`${base}/subscriptions`, { method: 'PUT', ...options })
    assert.equal(invalid.status, status)
    assert.equal(invalid.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await invalid.json(), { error: 'Corps JSON invalide ou trop volumineux' })
  }
  assert.equal((await fetch(`${base}/subscriptions`, { method: 'PUT', headers, body: JSON.stringify({ subscription: subscription(), stops: [{ ...customStop, notifyIntervalMinutes: 0 }] }) })).status, 400)
  const response = await fetch(`${base}/subscriptions`, { method: 'PUT', headers, body })
  assert.equal(response.status, 200)
  const credentials = await response.json()
  assert.deepEqual(store.records.get(credentials.id).stops, [customStop])
  assert.equal((await fetch(`${base}/subscriptions/${credentials.id}`, { method: 'DELETE', headers })).status, 401)
  assert.equal((await fetch(`${base}/subscriptions/${credentials.id}`, { method: 'DELETE', headers: { ...headers, Authorization: `Bearer ${credentials.token}` } })).status, 204)

  t.mock.method(store, 'save', async () => { throw new Error('contenu-confidentiel') })
  const failure = await fetch(`${base}/subscriptions`, { method: 'PUT', headers, body })
  assert.equal(failure.status, 500)
  assert.equal(failure.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await failure.json(), { error: 'Erreur du service de notifications' })
  assert.deepEqual(logger.error.mock.calls.map(({ arguments: args }) => args), [
    ['[http] Erreur de traitement', { code: 'INTERNAL_ERROR', status: 500, route: '/subscriptions' }],
  ])
})

test('API HTTP désactivée sans configuration VAPID : refus explicite', async (t) => {
  const app = express()
  app.use(createNotificationRouter({ store: null, origins: new Set() }))
  app.use(createErrorHandler())
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  assert.deepEqual(await (await fetch(`${base}/config`)).json(), { enabled: false, publicKey: null })
  assert.equal((await fetch(`${base}/subscriptions`, { method: 'PUT' })).status, 503)
})

test('backend réel configuré avec VAPID : démarrage et gestion HTTP des abonnements', { timeout: 15_000 }, async (t) => {
  const { path } = await fixture(t)
  const keys = webPush.generateVAPIDKeys()
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../serveur.js', import.meta.url))], {
    cwd: dirname(path),
    env: { APIKEY: 'cle-ginko-fictive', PORT: '0', VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:test@example.com', WEB_PUSH_STORE_PATH: path, WEB_PUSH_ORIGINS: 'http://localhost:5173' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      child.kill()
      await exited
    }
  })
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Démarrage backend trop long')), 10000)
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk.toString()
      const listening = output.match(/Server is running on port (\d+)\r?\n/)
      if (listening) { clearTimeout(timeout); resolve(Number(listening[1])) }
    })
    child.once('exit', () => { clearTimeout(timeout); reject(new Error('Backend arrêté avant le démarrage')) })
  })
  const base = `http://127.0.0.1:${port}/api/notifications`
  const serverBase = `http://127.0.0.1:${port}`
  assert.equal(await (await fetch(`${serverBase}/health`)).text(), 'ok')
  for (const query of ['', '?latitude=47abc&longitude=6', '?latitude=91&longitude=6', '?latitude=47&longitude=181', '?latitude=47&latitude=48&longitude=6']) {
    const invalid = await fetch(`${serverBase}/api/getArretsProches${query}`)
    assert.equal(invalid.status, 400)
    assert.match((await invalid.json()).error, /Latitude/)
  }
  const config = await (await fetch(`${base}/config`)).json()
  assert.equal(config.enabled, true)
  assert.equal(config.publicKey, keys.publicKey)
  const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }
  // Aucun arrêt surveillé dans cet essai : pas d'envoi vers un véritable fournisseur.
  const response = await fetch(`${base}/subscriptions`, { method: 'PUT', headers, body: JSON.stringify({ subscription: subscription(), stops: [] }) })
  assert.equal(response.status, 200)
  const credentials = await response.json()
  assert.equal((await fetch(`${base}/subscriptions/${credentials.id}`, { method: 'DELETE', headers: { ...headers, Authorization: `Bearer ${credentials.token}` } })).status, 204)
  if (process.platform !== 'win32') {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(3000) })
    child.kill('SIGTERM')
    assert.deepEqual(await exited, [0, null])
  }
})


test('délais personnalisés : 8, 5, 2 minutes, sans doublon ni rafale', () => {
  const custom = { ...stop, notifyBeforeMinutes: 8, notifyIntervalMinutes: 3 }
  let state = null
  for (const [seconds, expected] of [[600, false], [480, true], [470, false], [300, true], [290, false], [120, true], [0, false]]) {
    const update = evaluateArrival(custom, [passage(seconds)], state)
    assert.equal(Boolean(update.payload), expected)
    state = update.state
  }
  const late = evaluateArrival(custom, [passage(60)], null)
  assert.deepEqual(late.state.notified, [8, 5, 2])
  assert.equal(evaluateArrival(custom, [passage(30)], late.state).payload, null)
  assert.ok(evaluateArrival(custom, [passage(480, '43')], state).payload)
})

test('valide les délais, y compris un intervalle supérieur au délai initial', () => {
  assert.equal(validateStops([{ ...stop, notifyBeforeMinutes: 8, notifyIntervalMinutes: 10 }])[0].notifyIntervalMinutes, 10)
  for (const field of ['notifyBeforeMinutes', 'notifyIntervalMinutes']) {
    for (const value of [0, -1, 61, 1.5, '3', null]) {
      assert.throws(() => validateStops([{ ...stop, [field]: value }]), { status: 400 })
    }
  }
})

test('un changement de délais applique les nouveaux seuils au passage courant', () => {
  const first = evaluateArrival(stop, [passage(120)], null)
  const custom = { ...stop, notifyBeforeMinutes: 8, notifyIntervalMinutes: 3 }
  assert.ok(evaluateArrival(custom, [passage(120)], first.state).payload)
})
