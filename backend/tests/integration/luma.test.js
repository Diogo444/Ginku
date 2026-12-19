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

function user(text) {
  return { type: 'user_input', content: [{ type: 'text', text }] }
}

function answer(text) {
  return { type: 'model_output', content: [{ type: 'text', text }] }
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
  assert.equal(params.generation_config.tool_choice, 'auto')
  assert.deepEqual(params.tools.map(({ name }) => name), ['set_theme', 'set_high_contrast'])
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

test('Luma transmet les deux actions locales validées en un seul appel Gemini', async (t) => {
  const create = t.mock.fn(async () => ({
    status: 'requires_action',
    steps: [
      { type: 'thought', signature: 'interne' },
      { type: 'function_call', id: '1', name: 'set_theme', arguments: { theme: 'dark' } },
      { type: 'function_call', id: '2', name: 'set_high_contrast', arguments: { enabled: true } },
    ],
  }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const response = await post(request, { message: 'Passe en sombre et active le contraste.' })
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.deepEqual(data.actions, [
    { name: 'set_theme', theme: 'dark' },
    { name: 'set_high_contrast', enabled: true },
  ])
  assert.doesNotMatch(JSON.stringify(data), /signature|interne|function_call/)
  assert.equal(create.mock.callCount(), 1)

  create.mock.mockImplementationOnce(async () => ({
    status: 'requires_action',
    steps: [{ type: 'function_call', id: '3', name: 'set_high_contrast', arguments: { enabled: false } }],
  }))
  const disabled = await post(request, { message: 'Désactive le contraste élevé.' })
  assert.deepEqual((await disabled.json()).actions, [{ name: 'set_high_contrast', enabled: false }])
})

test('Luma conserve les étapes Gemini, isole les conversations et peut rejouer un contexte', async (t) => {
  const steps = [{ type: 'thought', signature: 'interne' }, answer('Clair ou sombre ?')]
  const create = t.mock.fn(async () => ({
    status: 'completed', output_text: 'Clair ou sombre ?', steps,
  }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const first = await post(request, { message: 'Change mon thème.', contextId: null })
  const firstData = await first.json()
  assert.equal(first.status, 200)
  assert.equal(typeof firstData.contextId, 'string')
  assert.doesNotMatch(JSON.stringify(firstData), /signature|interne/)
  assert.deepEqual(create.mock.calls[0].arguments[0].input, [user('Change mon thème.')])

  const body = { message: 'Sombre.', contextId: firstData.contextId }
  const second = await post(request, body)
  assert.equal(second.status, 200)
  const secondData = await second.json()
  assert.notEqual(secondData.contextId, firstData.contextId)
  const expected = [user('Change mon thème.'), ...steps, user('Sombre.')]
  assert.deepEqual(create.mock.calls[1].arguments[0].input, expected)
  assert.equal(create.mock.calls[1].arguments[0].store, false)

  // Réessayer la même demande n'insère aucun échange en double.
  await post(request, body)
  assert.deepEqual(create.mock.calls[2].arguments[0].input, expected)
  await post(request, { message: 'Une autre conversation.', contextId: null })
  assert.deepEqual(create.mock.calls[3].arguments[0].input, [user('Une autre conversation.')])
})

test('Luma réinjecte les résultats réels des fonctions avant le message suivant', async (t) => {
  const calls = [
    { type: 'function_call', id: '1', name: 'set_theme', arguments: { theme: 'dark' } },
    { type: 'function_call', id: '2', name: 'set_high_contrast', arguments: { enabled: true } },
  ]
  const steps = [{ type: 'thought', signature: 'opaque' }, ...calls]
  const create = t.mock.fn(async () => ({ status: 'requires_action', steps }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const first = await post(request, { message: 'Adapte mon affichage.', contextId: null })
  const { contextId } = await first.json()
  assert.equal(first.status, 200)
  const followup = { contextId, message: 'Est-ce que cela a fonctionné ?' }
  for (const actionResults of [[], [{ name: 'set_theme', status: 'saved' }], [
    { name: 'set_theme', status: 'failed' }, { name: 'set_high_contrast', status: 'saved' },
  ]]) {
    assert.equal((await post(request, { ...followup, actionResults })).status, 400)
  }
  assert.equal(create.mock.callCount(), 1)

  create.mock.mockImplementationOnce(async () => ({
    status: 'completed', output_text: 'Le contraste a échoué.', steps: [answer('Le contraste a échoué.')],
  }))
  const response = await post(request, {
    ...followup,
    actionResults: [{ name: 'set_theme', status: 'unsaved' }, { name: 'set_high_contrast', status: 'failed' }],
  })
  assert.equal(response.status, 200)
  const input = create.mock.calls[1].arguments[0].input
  assert.deepEqual(input.slice(0, 4), [user('Adapte mon affichage.'), ...steps])
  assert.deepEqual(input.slice(4, 6), [
    { type: 'function_result', name: 'set_theme', call_id: '1', result: [
      { type: 'text', text: JSON.stringify({ theme: 'dark', applied: true, saved: false }) },
    ] },
    { type: 'function_result', name: 'set_high_contrast', call_id: '2', result: [
      { type: 'text', text: JSON.stringify({ enabled: true, applied: false, saved: false }) },
    ] },
  ])
  assert.deepEqual(input.at(-1), user('Est-ce que cela a fonctionné ?'))
  assert.equal(create.mock.callCount(), 2)
})

test('Luma borne la mémoire à vingt échanges et rejette les contextes expirés', async (t) => {
  const create = t.mock.fn(async () => ({
    status: 'completed', output_text: 'Bonjour.', steps: [answer('Bonjour.')],
  }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request, advance } = await startBackend(t, {}, gemini)
  let contextId = null
  for (let i = 0; i < 22; i++) {
    if (i === 20) advance(60_000)
    const response = await post(request, { message: `Échange ${i}`, contextId })
    assert.equal(response.status, 200)
    contextId = (await response.json()).contextId
  }
  const recent = create.mock.calls[21].arguments[0].input
  assert.equal(recent.length, 39)
  assert.deepEqual(recent[0], user('Échange 2'))
  assert.deepEqual(recent.at(-1), user('Échange 21'))
  advance(30 * 60_000)
  assert.equal((await post(request, { message: 'Suite', contextId })).status, 409)
  assert.equal((await post(request, { message: 'Suite', contextId: 'incorrect' })).status, 400)
  assert.equal(create.mock.callCount(), 22)
})

test('Luma écarte entièrement les lots invalides, inconnus, incomplets ou contradictoires', async (t) => {
  const theme = { type: 'function_call', id: '1', name: 'set_theme', arguments: { theme: 'dark' } }
  const create = t.mock.fn()
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const invalidCalls = [
    { name: 'set_high_contrast', arguments: { enabled: 'false' } },
    { name: 'set_high_contrast', arguments: { enabled: true, extra: 'privé' } },
    { name: 'set_high_contrast', arguments: {} },
    { name: 'set_high_contrast', arguments: null },
    { name: 'set_theme', arguments: { theme: 'light' } },
    { name: 'set_theme', arguments: { theme: 'privé' } },
    { name: 'unknown', arguments: { enabled: true } },
  ]
  for (const call of invalidCalls) {
    create.mock.mockImplementationOnce(async () => ({
      status: 'requires_action',
      steps: [theme, { type: 'function_call', id: '2', ...call }],
    }))
    const response = await post(request, { message: 'Change les réglages.' })
    assert.equal(response.status, 502)
    assert.doesNotMatch(await response.text(), /privé|actions/)
  }
  create.mock.mockImplementationOnce(async () => ({ status: 'incomplete', steps: [theme] }))
  assert.equal((await post(request, { message: 'Passe en sombre.' })).status, 502)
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
