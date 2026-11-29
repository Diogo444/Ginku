import assert from 'node:assert/strict'
import test from 'node:test'
import { startBackend } from './serveur.fixture.js'

test('les réglages du cache chargés au démarrage contrôlent le TTL et la capacité', { timeout: 10_000 }, async (t) => {
  const { upstream, request, calls, advance } = await startBackend(t, {
    CACHE_MAX_ENTRIES: '2', CACHE_TTL_REALTIME_MS: '5', CACHE_SWEEP_INTERVAL_MS: '2',
  })
  upstream.respond = (_url, { num }) => ({ num })

  async function readVehicle(num) {
    const response = await request(`/api/detailsVehiculeTempsReel/${num}`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { num })
    return calls.map(({ query }) => query.num)
  }

  assert.deepEqual(await readVehicle('1'), ['1'])
  advance(4)
  assert.deepEqual(await readVehicle('1'), ['1'])
  advance(1)
  assert.deepEqual(await readVehicle('1'), ['1', '1'])
  await readVehicle('2')
  await readVehicle('1')
  await readVehicle('3')
  assert.deepEqual(await readVehicle('1'), ['1', '1', '2', '3'])
  assert.deepEqual(await readVehicle('2'), ['1', '1', '2', '3', '2'])
})
