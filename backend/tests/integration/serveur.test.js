import assert from 'node:assert/strict'
import test from 'node:test'
import { fakeKey, startBackend } from './serveur.fixture.js'

const stop = (id, nom) => ({ id, nom, latitude: 47.2, longitude: 6, accessibilite: true })
const departure = stop('A', 'École')
const platform = stop('A2', 'Ecole')
const arrival = stop('C', 'Gare')
const line = (id, variant, destination) => ({
  id, numLignePublic: id, libellePublic: `Ligne ${id}`, variantes: [{ id: variant, destination }],
})
const direct = line(1, 11, 'Gare')
const first = line(2, 22, 'Centre')
const passage = { idLigne: 2, destination: 'CENTRE', temps: '2 min', tempsEnSeconde: 120, fiable: true }
const times = { listeTemps: [passage], lieu: 'École' }
const stops = [departure, platform, arrival]
const day = 86_400_000

// URL publique, chemin Ginko, paramètres amont, TTL, réponse et erreur publique.
const routes = [
  ['/search', '/DR/getArrets.do', {}, day, stops, 500],
  ['/detailsVehicule/42', '/DR/getDetailsVehicule.do', { num: '42' }, day, { num: '42' }, 500],
  ['/detailsVehiculeTempsReel/42', '/TR/getDetailsVehicule.do', { num: '42' }, 15_000, { retard: 0 }, 500],
  ['/getLingnes', '/DR/getLignes.do', {}, 60_000, [direct], 500],
  ['/getArretFromLigne/1/11', '/DR/getDetailsVariante.do', { idLigne: '1', idVariante: '11' }, 60_000, [departure, arrival], 500],
  ['/getVariantesDesservantArret/A', '/DR/getVariantesDesservantArret.do', { idArret: 'A' }, 60_000, [direct, first], 500],
  ['/getTempsLieu/%C3%89cole', '/TR/getTempsLieu.do', { nom: 'École', nb: 3 }, 15_000, times, 500],
  ['/getTempsArret/%20A%20', '/TR/getTempsLieu.do', { idArret: 'A', nb: 3 }, 15_000, times, 502],
  ['/getArretsProches?latitude=47.2&longitude=6', '/DR/getArretsProches.do', { latitude: 47.2, longitude: 6 }, 30_000, [departure], 502],
  ['/etatLignes', '/TR/getEtatLignes.do', {}, 60_000, [{ idLigne: '1', etat: 1 }], 502, 'Upstream fetch failed'],
  ['/messages/%201%20', '/TR/getMessages.do', { idLignes: '1' }, 60_000, [{ titre: 'Travaux' }], 502],
]

async function assertJson(response, status, body) {
  assert.equal(response.status, status)
  assert.match(response.headers.get('content-type'), /^application\/json\b/)
  const data = await response.json()
  if (body !== undefined) assert.deepEqual(data, body)
  return data
}

function upstreamFailure() {
  throw Object.assign(new Error(fakeKey), {
    code: 'ERR_BAD_RESPONSE', response: { status: 503, data: fakeKey }, config: { params: { apiKey: fakeKey } },
  })
}

test('Contrats HTTP du backend avec Ginko simulé', { timeout: 20_000 }, async (t) => {
  const { upstream, request, calls, errors, server, advance } = await startBackend(t)

  for (const [path, url, query, ttl, body, status, error = 'Error fetching data'] of routes) {
    await t.test(`${path} : contrat HTTP, reprise après erreur et TTL`, async () => {
      calls.length = 0
      upstream.respond = upstreamFailure
      const failed = await request(`/api${path}`)
      if (status === 500) {
        assert.equal(failed.status, 500)
        assert.match(failed.headers.get('content-type'), /^text\/html\b/)
        assert.equal(await failed.text(), error)
      } else {
        await assertJson(failed, status, { error })
      }

      upstream.respond = () => body
      await assertJson(await request(`/api${path}`), 200, body)
      advance(ttl - 1)
      await assertJson(await request(`/api${path}`), 200, body)
      assert.deepEqual(calls, [{ url, query }, { url, query }])
      advance(1)
      await assertJson(await request(`/api${path}`), 200, body)
      assert.deepEqual(calls, Array.from({ length: 3 }, () => ({ url, query })))
    })
  }

  await t.test('validation locale : erreurs JSON avant tout appel Ginko', async () => {
    calls.length = 0
    for (const [path, error] of [
      ['/getTempsArret/%20', 'Paramètre idArret requis'],
      ['/messages/%20', 'Paramètre idLigne requis'],
      ['/getArretsProches?latitude=47&latitude=48&longitude=6', 'Latitude entre -90 et 90 et longitude entre -180 et 180 requises'],
    ]) {
      await assertJson(await request(`/api${path}`), 400, { error })
    }
    assert.deepEqual(calls, [])
  })

  await t.test('réponse Ginko mal formée pour les états de lignes puis reprise immédiate', async () => {
    advance(60_000)
    upstream.respond = () => ({ inattendu: true })
    await assertJson(await request('/api/etatLignes'), 502, { error: 'Malformed upstream response' })
    upstream.respond = () => [{ idLigne: '1', etat: 1 }]
    await assertJson(await request('/api/etatLignes'), 200, [{ idLigne: '1', etat: 1 }])
  })

  await t.test('deux couples ligne-variante contenant un tiret gardent des entrées distinctes', async () => {
    upstream.respond = (_url, { idLigne, idVariante }) => [{ idLigne, idVariante }]
    await assertJson(await request('/api/getArretFromLigne/a-b/c'), 200, [{ idLigne: 'a-b', idVariante: 'c' }])
    await assertJson(await request('/api/getArretFromLigne/a/b-c'), 200, [{ idLigne: 'a', idVariante: 'b-c' }])
  })

  await t.test('une coupure réseau sans réponse HTTP ne pollue pas le cache', async () => {
    calls.length = 0
    const initialLogCount = errors.mock.callCount()
    const path = '/api/getTempsArret/R'
    upstream.respond = () => { throw Object.assign(new Error('Connexion interrompue'), { code: 'ECONNRESET' }) }
    await assertJson(await request(path), 502, { error: 'Error fetching data' })
    assert.deepEqual(errors.mock.calls.at(-1).arguments.slice(1), [{ code: 'ECONNRESET', status: null }])
    assert.equal(errors.mock.callCount(), initialLogCount + 1)
    upstream.respond = () => times
    await assertJson(await request(path), 200, times)
    await assertJson(await request(path), 200, times)
    assert.equal(calls.length, 2)
  })

  await t.test('paramètre de route mal encodé : 400 sans détail ni appel amont', async () => {
    calls.length = 0
    const invalid = await request('/api/getTempsArret/%ZZ')
    assert.equal(invalid.status, 400)
    assert.equal(await invalid.text(), 'Bad Request')
    assert.deepEqual(calls, [])
  })

  await t.test('deux requêtes GPS simultanées dans la même cellule partagent un appel', async () => {
    advance(30_000)
    calls.length = 0
    const completed = Promise.withResolvers()
    upstream.respond = () => completed.promise
    const secondRequest = Promise.withResolvers()
    let requests = 0
    const onRequest = () => {
      if (++requests === 2) secondRequest.resolve()
    }
    server.on('request', onRequest)
    const first = request('/api/getArretsProches?latitude=47.2001&longitude=6')
    const second = request('/api/getArretsProches?latitude=47.2002&longitude=6')
    const responses = Promise.all([first, second])
    try {
      // La seconde requête entre dans Express pendant que l’adaptateur attend la réponse amont.
      await Promise.race([secondRequest.promise, responses])
      assert.equal(calls.length, 1)
      completed.resolve([departure])
      for (const response of await responses) await assertJson(response, 200, [departure])
      assert.equal(calls.length, 1)
    } finally {
      completed.resolve([departure])
      server.off('request', onRequest)
      await responses.catch(() => {})
    }
  })

  await t.test('healthcheck et notifications sans VAPID', async () => {
    const health = await request('/health')
    assert.equal(health.status, 200)
    assert.equal(await health.text(), 'ok')
    const config = await request('/api/notifications/config')
    assert.equal(config.headers.get('cache-control'), 'no-store')
    await assertJson(config, 200, { enabled: false, publicKey: null })
    await assertJson(await request('/api/notifications/subscriptions', { method: 'PUT' }), 503, {
      error: 'Les notifications Web ne sont pas configurées sur le serveur',
    })
  })

  await t.test('les routes retirées répondent 404 sans appeler Ginko', async () => {
    calls.length = 0
    for (const path of ['/api/itineraire?depart=ecole&arrivee=gare', '/api/rechercherArrets?recherche=ecole']) {
      const response = await request(path)
      assert.equal(response.status, 404)
      await response.text()
    }
    assert.deepEqual(calls, [])
  })
})
