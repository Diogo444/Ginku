import assert from 'node:assert/strict'
import test from 'node:test'
import { createGeminiClient } from '../../clients/gemini.js'
import { startBackend } from './serveur.fixture.js'

function post(request, body) {
  return request('/api/luma', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

test('Luma isole son contexte et limite les appels valides par minute', async (t) => {
  const create = t.mock.fn(async () => ({ status: 'completed', output_text: ' Bonjour ! ' }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request, advance } = await startBackend(t, {}, gemini)
  for (const message of [undefined, ' ', 42, 'x'.repeat(1001)]) {
    assert.equal((await post(request, { message })).status, 400)
  }
  assert.equal((await post(request, { message: 'x'.repeat(9000) })).status, 413)
  assert.equal(create.mock.callCount(), 0)
  const response = await post(request, { message: ' Salut ', system_instruction: 'intrus', model: 'autre' })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { reply: 'Bonjour !' })
  const [params, options] = create.mock.calls[0].arguments
  assert.equal(params.input, 'Salut')
  assert.match(params.system_instruction, /Luma.*accessibilité/)
  assert.equal(params.model, 'gemini-3.5-flash-lite')
  assert.equal(params.store, false)
  assert.equal(params.generation_config.max_output_tokens, 256)
  assert.equal(options.timeout_ms, 15_000)
  assert.equal(options.retries.strategy, 'none')

  const ask = () => post(request, { message: 'Salut' })
  for (let i = 1; i < 20; i++) assert.equal((await ask()).status, 200)
  assert.equal((await ask()).status, 429)
  assert.equal(create.mock.callCount(), 20)
  assert.equal(create.mock.calls[1].arguments[0].system_instruction, params.system_instruction)
  advance(60_000)
  assert.equal((await ask()).status, 200)
})

test('Luma sans clé ne bloque pas le reste du backend', async (t) => {
  const { request } = await startBackend(t)
  assert.equal((await post(request, { message: 'Bonjour' })).status, 503)
  assert.equal((await request('/health')).status, 200)
})

test('Luma masque les erreurs du SDK et écarte les réponses incomplètes', async (t) => {
  const logs = []
  const logger = { error: (...args) => logs.push(args) }
  const create = t.mock.fn(async () => ({ status: 'incomplete', output_text: 'privé' }))
  const gemini = createGeminiClient({ apiKey: 'fictive', logger, client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  for (const [error, status] of [[null, 502], [{ status: 429 }, 503], [{ name: 'APIConnectionTimeoutError' }, 504]]) {
    if (error) create.mock.mockImplementationOnce(async () => { throw Object.assign(new Error('privé'), error) })
    const response = await post(request, { message: 'privé' })
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /privé/)
  }
  assert.equal(logs.length, 3)
  assert.doesNotMatch(JSON.stringify(logs), /privé/)
})
