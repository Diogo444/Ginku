import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseEnvironment } from '../../config/env.js'

const runNode = promisify(execFile).bind(null, process.execPath)
const apiEnv = { APIKEY: 'cle-fictive' }
const vapidEnv = {
  VAPID_PUBLIC_KEY: 'publique-fictive',
  VAPID_PRIVATE_KEY: 'privee-fictive',
  VAPID_SUBJECT: 'mailto:test@example.com',
}

test('configuration HTTP : port par défaut, port dynamique et clé obligatoire', () => {
  const { cache, ...config } = parseEnvironment(apiEnv)
  assert.deepEqual(config, { port: 3000, apiKey: 'cle-fictive', geminiApiKey: null, webPush: null })
  assert.deepEqual(cache, {
    defaultTtlMs: 60_000, realtimeTtlMs: 15_000, nearbyTtlMs: 30_000,
    staticTtlMs: 86_400_000, maxEntries: 2048, sweepIntervalMs: 30_000,
  })
  assert.equal(parseEnvironment({ ...apiEnv, PORT: ' 0 ' }).port, 0)
  assert.equal(parseEnvironment({ ...apiEnv, PORT: '65535' }).port, 65535)
  for (const PORT of ['-1', '3.14', '65536', 'nom-de-socket']) {
    assert.throws(() => parseEnvironment({ ...apiEnv, PORT }), { message: 'PORT doit être un entier entre 0 et 65535' })
  }
  for (const APIKEY of [undefined, '', '   ']) {
    assert.throws(() => parseEnvironment({ APIKEY }), { message: 'APIKEY est obligatoire pour accéder à Ginko' })
  }
})

test('configuration du cache : six valeurs facultatives et validation des entiers', () => {
  const { cache } = parseEnvironment({
    ...apiEnv, CACHE_MAX_ENTRIES: ' 7 ', CACHE_SWEEP_INTERVAL_MS: '8', CACHE_TTL_DEFAULT_MS: '9',
    CACHE_TTL_REALTIME_MS: '10', CACHE_TTL_NEARBY_MS: '11', CACHE_TTL_STATIC_MS: '12',
  })
  assert.deepEqual(cache, {
    maxEntries: 7, sweepIntervalMs: 8, defaultTtlMs: 9, realtimeTtlMs: 10, nearbyTtlMs: 11, staticTtlMs: 12,
  })
  assert.equal(parseEnvironment({ ...apiEnv, CACHE_MAX_ENTRIES: '' }).cache.maxEntries, 2048)
  for (const value of ['0', '-1', '1.5', '1e3', '9007199254740992']) {
    assert.throws(() => parseEnvironment({ ...apiEnv, CACHE_MAX_ENTRIES: value }), {
      message: 'CACHE_MAX_ENTRIES doit être un entier positif',
    })
  }
})

test('Web Push : configuration partielle désactivée et valeurs par défaut préservées', () => {
  assert.equal(parseEnvironment({ ...apiEnv, ...vapidEnv, VAPID_PRIVATE_KEY: ' ' }).webPush, null)
  assert.deepEqual(parseEnvironment({ ...apiEnv, ...vapidEnv }).webPush, {
    vapid: { publicKey: 'publique-fictive', privateKey: 'privee-fictive', subject: 'mailto:test@example.com' },
    origins: new Set(['https://ginku.diogo-andrade.org', 'http://localhost:5173']),
    storePath: resolve('data/web-push-subscriptions.json'),
  })
})

test('Web Push : origines personnalisées et chemin du volume Docker', () => {
  const { webPush } = parseEnvironment({
    ...apiEnv, ...vapidEnv,
    WEB_PUSH_ORIGINS: ' https://app.example.org , http://localhost:4173, https://app.example.org ',
    WEB_PUSH_STORE_PATH: '/app/data/web-push-subscriptions.json',
  })
  assert.deepEqual(webPush.origins, new Set(['https://app.example.org', 'http://localhost:4173']))
  assert.equal(webPush.storePath, resolve('/app/data/web-push-subscriptions.json'))
  for (const WEB_PUSH_ORIGINS of ['https://app.example.org/chemin', 'ftp://app.example.org', '*']) {
    assert.throws(() => parseEnvironment({ ...apiEnv, ...vapidEnv, WEB_PUSH_ORIGINS }), /WEB_PUSH_ORIGINS/)
  }
  assert.throws(() => parseEnvironment({ ...apiEnv, ...vapidEnv, WEB_PUSH_STORE_PATH: 'abc\0def' }), /WEB_PUSH_STORE_PATH/)
})

test('chargement local : les variables du processus priment sur .env', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ginku-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, '.env'), 'PORT=4567\nAPIKEY=cle-fichier\n', { mode: 0o600 })
  const configUrl = new URL('../../config/env.js', import.meta.url).href
  const { stdout } = await runNode(['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { loadConfig } from ${JSON.stringify(configUrl)}
    const config = loadConfig()
    assert.equal(config.apiKey, 'cle-processus')
    assert.equal(config.port, 4567)
  `], { cwd: directory, env: { APIKEY: 'cle-processus' }, timeout: 3000 })
  assert.equal(stdout, '')
})

test('le point d’entrée refuse une configuration invalide sans journaliser sa valeur', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ginku-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const entry = fileURLToPath(new URL('../../serveur.js', import.meta.url))
  for (const [env, message] of [
    [{}, /APIKEY est obligatoire/],
    [{ ...apiEnv, PORT: 'valeur-confidentielle' }, /PORT doit être un entier/],
    [{ ...apiEnv, ...vapidEnv, VAPID_SUBJECT: 'valeur-confidentielle' }, /Configuration VAPID invalide/],
  ]) {
    await assert.rejects(runNode([entry], { cwd: directory, env, timeout: 3000 }), (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, message)
      assert.doesNotMatch(error.stderr, /valeur-confidentielle|cle-fictive|privee-fictive/)
      assert.equal(error.stdout, '')
      return true
    })
  }
})
