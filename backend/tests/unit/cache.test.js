import assert from 'node:assert/strict'
import test from 'node:test'
import { cacheKey, createCache } from '../../core/cache.js'

function fixture(overrides = {}) {
  let time = 0
  const fetch = createCache({
    maxEntries: 2, defaultTtlMs: 20, sweepIntervalMs: 10, now: () => time, ...overrides,
  })
  return { fetch, advance(ms) { time += ms } }
}

test('durée mesurée à partir de la réponse, expiration à la borne exacte', async () => {
  const { fetch, advance } = fixture()
  assert.equal(await fetch('a', () => { advance(100); return 'première' }), 'première')
  advance(19)
  assert.equal(await fetch('a', () => assert.fail('entrée encore valide')), 'première')
  advance(1)
  assert.equal(await fetch('a', () => 'seconde'), 'seconde')
})

test('les appelants simultanés partagent le chargement d’une même clé', async () => {
  const { fetch } = fixture()
  const deferred = Promise.withResolvers()
  const first = fetch('a', () => deferred.promise)
  const second = fetch('a', () => assert.fail('chargement déjà en cours'))
  assert.equal(await fetch('b', () => 'indépendant'), 'indépendant')
  deferred.resolve(['valeur'])
  assert.deepEqual(await Promise.all([first, second]), [['valeur'], ['valeur']])
})

test('un échec partagé libère la clé et permet un nouvel essai', async () => {
  const { fetch } = fixture()
  const failure = new Error('amont indisponible')
  const first = fetch('a', () => { throw failure })
  const second = fetch('a', () => assert.fail('chargement déjà en cours'))
  assert.deepEqual(await Promise.allSettled([first, second]), [
    { status: 'rejected', reason: failure },
    { status: 'rejected', reason: failure },
  ])
  await assert.rejects(fetch('a', () => Promise.reject(failure)), failure)
  assert.equal(await fetch('a', () => 'rétabli'), 'rétabli')
})

test('une valeur absente est ignorée, les réponses vides valides sont conservées', async () => {
  const { fetch } = fixture()
  assert.equal(await fetch('a', () => undefined), undefined)
  assert.equal(await fetch('a', () => null), null)
  assert.deepEqual(await fetch('b', () => []), [])
  assert.equal(await fetch('a', () => assert.fail('null est une réponse valide')), null)
  assert.deepEqual(await fetch('b', () => assert.fail('un tableau vide est une réponse valide')), [])
})

test('à capacité maximale, la lecture protège une entrée récemment utilisée', async () => {
  const { fetch } = fixture()
  await fetch('a', () => 'a')
  await fetch('b', () => 'b')
  await fetch('a', () => assert.fail('entrée encore valide'))
  await fetch('c', () => 'c')
  assert.equal(await fetch('a', () => assert.fail('entrée récemment utilisée')), 'a')
  assert.equal(await fetch('b', () => 'b rechargé'), 'b rechargé')
})

test('une lecture réussie déclenche la purge d’une autre clé expirée', async () => {
  const { fetch, advance } = fixture({ maxEntries: 3 })
  await fetch('valide', () => 'à conserver')
  await fetch('court', () => 'à purger', 5)
  await fetch('autre', () => 'encore disponible')
  advance(10)
  assert.equal(await fetch('autre', () => assert.fail('entrée encore valide')), 'encore disponible')
  await fetch('nouveau', () => 'nouveau')
  assert.equal(await fetch('valide', () => assert.fail('la purge a libéré une place')), 'à conserver')
  assert.equal(await fetch('court', () => 'rechargé'), 'rechargé')
})

test('clés structurées : distinguent les paramètres composites et unifient les identifiants', () => {
  assert.notEqual(cacheKey('variante', 'a-b', 'c'), cacheKey('variante', 'a', 'b-c'))
  assert.notEqual(cacheKey('nom', '42'), cacheKey('id', '42'))
  assert.equal(cacheKey('arrêt', 42), cacheKey('arrêt', '42'))
})

test('une capacité, un intervalle ou un TTL invalides sont refusés', async () => {
  assert.throws(() => fixture({ maxEntries: 0 }), RangeError)
  assert.throws(() => fixture({ sweepIntervalMs: Infinity }), RangeError)
  await assert.rejects(fixture().fetch('a', () => assert.fail('TTL invalide'), NaN), RangeError)
})
