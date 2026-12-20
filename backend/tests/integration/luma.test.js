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
  assert.equal(params.generation_config.max_output_tokens, 512)
  assert.equal(params.generation_config.tool_choice, 'auto')
  assert.deepEqual(params.tools.map(({ name }) => name), ['set_theme', 'set_high_contrast', 'set_theme_colors', 'reset_theme_colors', 'set_interface_style', 'reset_interface_style', 'set_scoped_style', 'reset_scoped_style'])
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

test('Luma transmet une palette partielle et mémorise les couleurs réellement appliquées', async (t) => {
  const colors = {
    background: '#FFFFFF', surface: '#FFFFFF', text: '#000000', surfaceText: '#000000',
    secondaryText: '#444444', button: '#C52D45', buttonText: '#FFFFFF', accent: '#444444',
    border: '#555555', navigation: '#FFFFFF', navigationText: '#000000',
  }
  const appearance = { theme: 'light', highContrast: false, custom: true, colors }
  const call = { type: 'function_call', id: 'palette', name: 'set_theme_colors', arguments: {
    colors: { background: '#FFFFFF', text: '#FFFFFF' },
  } }
  const create = t.mock.fn(async () => ({ status: 'requires_action', steps: [call] }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const first = await post(request, { message: 'Fond blanc et texte blanc', contextId: null, appearance })
  assert.equal(first.status, 200)
  const { actions, contextId } = await first.json()
  assert.deepEqual(actions, [{ name: 'set_theme_colors', colors: call.arguments.colors }])
  assert.match(create.mock.calls[0].arguments[0].input[0].content[0].text, /text\/surfaceText\/navigationText=#000000|text\/surfaceText\/navigationText\/[a-zA-Z/]+=#000000/)

  create.mock.mockImplementationOnce(async () => ({
    status: 'completed', output_text: 'Texte noir.', steps: [answer('Texte noir.')],
  }))
  const result = await post(request, {
    message: 'Quelle couleur a été appliquée ?', contextId, appearance,
    actionResults: [{ name: call.name, status: 'saved', colors, visible: true }],
  })
  assert.equal(result.status, 200)
  const input = create.mock.calls[1].arguments[0].input
  assert.deepEqual(JSON.parse(input[2].result[0].text), {
    applied: true, saved: true, resolvedColors: colors, visible: true,
  })

  assert.equal((await post(request, { message: 'change', appearance: { ...appearance, colors: { ...colors, text: 'url(invalide)' } } })).status, 400)
  for (const invalid of [{}, { text: 'blue' }, { unknown: '#123456' }, { text: '#12345678' }]) {
    create.mock.mockImplementationOnce(async () => ({
      status: 'requires_action', steps: [{ ...call, arguments: { colors: invalid } }],
    }))
    assert.equal((await post(request, { message: 'change' })).status, 502)
  }

  create.mock.mockImplementationOnce(async () => ({
    status: 'requires_action', steps: [{ type: 'function_call', id: 'reset', name: 'reset_theme_colors', arguments: {} }],
  }))
  const reset = await post(request, { message: 'Rétablis les couleurs' })
  assert.deepEqual((await reset.json()).actions, [{ name: 'reset_theme_colors' }])
})

test('Luma combine couleurs et style sans appel supplémentaire et valide les dimensions', async (t) => {
  const steps = [
    { type: 'function_call', id: 'color', name: 'set_theme_colors', arguments: { colors: { link: '#0000FF', icon: '#008000' } } },
    { type: 'function_call', id: 'style', name: 'set_interface_style', arguments: { style: { buttonHeight: 60, textSize: 20, underlineLinks: true } } },
  ]
  const create = t.mock.fn(async () => ({ status: 'requires_action', steps }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)
  const first = await post(request, { message: 'Liens bleus, icônes vertes, boutons grands et texte agrandi', contextId: null })
  assert.equal(first.status, 200)
  const { actions, contextId } = await first.json()
  assert.deepEqual(actions, [
    { name: 'set_theme_colors', colors: { link: '#0000FF', icon: '#008000' } },
    { name: 'set_interface_style', style: { buttonHeight: 60, textSize: 20, underlineLinks: true } },
  ])
  assert.equal(create.mock.callCount(), 1)
  create.mock.mockImplementationOnce(async () => ({ status: 'completed', output_text: 'Réglages appliqués.', steps: [answer('Réglages appliqués.')] }))
  const next = await post(request, { message: 'Quels réglages ?', contextId, actionResults: [
    { name: 'set_theme_colors', status: 'saved', colors: { link: '#0000FF', icon: '#008000' }, visible: true },
    { name: 'set_interface_style', status: 'saved', style: { buttonHeight: 60, textSize: 20, underlineLinks: true } },
  ] })
  assert.equal(next.status, 200)
  const input = create.mock.calls[1].arguments[0].input
  assert.deepEqual(JSON.parse(input[4].result[0].text), { applied: true, saved: true, style: { buttonHeight: 60, textSize: 20, underlineLinks: true } })
  for (const style of [{ iconSize: 400 }, { buttonHeight: 30 }, { textSize: '22px' }, { fontFamily: 'url(foo)' }, { underlineLinks: 'true' }, { scheduleTextSize: 120 }, { stopTextSize: 4 }, { secondaryTextSize: 100 }]) {
    create.mock.mockImplementationOnce(async () => ({ status: 'requires_action', steps: [{ ...steps[1], arguments: { style } }] }))
    assert.equal((await post(request, { message: 'change' })).status, 502)
  }

  create.mock.mockImplementationOnce(async () => ({
    status: 'requires_action',
    steps: [{
      type: 'function_call',
      id: 'transport-sizes',
      name: 'set_interface_style',
      arguments: { style: { scheduleTextSize: 48, stopTextSize: 22, destinationTextSize: 20, secondaryTextSize: 16 } },
    }],
  }))
  const transportSizes = await post(request, { message: 'Mets les horaires à 48 px, les arrêts à 22 px, les destinations à 20 px et le texte secondaire à 16 px.', contextId: null })
  assert.equal(transportSizes.status, 200)
  const transportData = await transportSizes.json()
  assert.deepEqual(transportData.actions, [{
    name: 'set_interface_style',
    style: { scheduleTextSize: 48, stopTextSize: 22, destinationTextSize: 20, secondaryTextSize: 16 },
  }])

  // Tour 2 automatique (message: null) avec actionResults -> réponse conversationnelle sans user_input vide.
  create.mock.mockImplementationOnce(async () => ({
    status: 'completed',
    output_text: 'J’ai mis les horaires à 48 px.',
    steps: [answer('J’ai mis les horaires à 48 px.')],
  }))
  const continuation = await post(request, {
    message: null,
    contextId: transportData.contextId,
    actionResults: [{ name: 'set_interface_style', status: 'saved', style: { scheduleTextSize: 48, stopTextSize: 22, destinationTextSize: 20, secondaryTextSize: 16 } }],
  })
  assert.equal(continuation.status, 200)
  assert.equal((await continuation.json()).reply, 'J’ai mis les horaires à 48 px.')
  const contInput = create.mock.calls.at(-1).arguments[0].input
  assert.equal(contInput.at(-1).type, 'function_result')
})

test('Luma gère les surcharges hiérarchiques par zone et élément sans toucher au reste', async (t) => {
  const scopedCall = {
    type: 'function_call',
    id: 'scoped-1',
    name: 'set_scoped_style',
    arguments: {
      changes: [{ scope: 'favorites', target: 'heading', style: { fontSize: 14, fontWeight: 500, borderWidth: 2, borderStyle: 'dashed', borderColor: '#FF00AA' } }],
    },
  }
  const create = t.mock.fn(async () => ({ status: 'requires_action', steps: [scopedCall] }))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)

  const res = await post(request, {
    message: 'Réduis le titre dans les favoris à 14 px.',
    contextId: null,
  })
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.deepEqual(data.actions, [{
    name: 'set_scoped_style',
    changes: [{ scope: 'favorites', target: 'heading', style: { fontSize: 14, fontWeight: 500, borderWidth: 2, borderStyle: 'dashed', borderColor: '#FF00AA' } }],
  }])

  create.mock.mockImplementationOnce(async () => ({
    status: 'completed',
    output_text: 'Titre des favoris réduit à 14 px.',
    steps: [answer('Titre des favoris réduit à 14 px.')],
  }))
  const followUp = await post(request, {
    message: null,
    contextId: data.contextId,
    actionResults: [{ name: 'set_scoped_style', status: 'saved', scopes: { favorites: { heading: { fontSize: 14, fontWeight: 500 } } } }],
  })
  assert.equal(followUp.status, 200)
  assert.equal((await followUp.json()).reply, 'Titre des favoris réduit à 14 px.')

  create.mock.mockImplementationOnce(async () => ({
    status: 'requires_action',
    steps: [{ type: 'function_call', id: 'scoped-bad', name: 'set_scoped_style', arguments: { changes: [{ scope: 'inconnu', target: 'heading', style: { fontSize: 14 } }] } }],
  }))
  assert.equal((await post(request, { message: 'Invalide' })).status, 502)

  create.mock.mockImplementationOnce(async () => ({
    status: 'requires_action',
    steps: [{ type: 'function_call', id: 'scoped-reset', name: 'reset_scoped_style', arguments: { scope: 'favorites', target: 'heading' } }],
  }))
  const resetRes = await post(request, { message: 'Réinitialise le titre des favoris.' })
  assert.equal(resetRes.status, 200)
  assert.deepEqual((await resetRes.json()).actions, [{ name: 'reset_scoped_style', scope: 'favorites', target: 'heading' }])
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

function postStream(request, body) {
  return request('/api/luma', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(body),
  })
}

function parseSseText(raw) {
  return raw
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      let event = 'message'
      const data = []
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trim())
      }
      return { event, data: JSON.parse(data.join('\n')) }
    })
}

async function* streamOf(events) {
  for (const event of events) yield event
}

test('Luma diffuse les fragments texte en SSE et reconstruit la mémoire multi-tours', async (t) => {
  const create = t.mock.fn(async () => streamOf([
    { event_type: 'interaction.created', interaction: { status: 'in_progress' } },
    { event_type: 'step.start', index: 0, step: { type: 'thought' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'sig-1' } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Appuyez sur ' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Tab.' } },
    { event_type: 'step.stop', index: 1 },
    { event_type: 'interaction.completed', interaction: { status: 'completed' } },
  ]))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)

  const first = await postStream(request, { message: 'Comment naviguer ?', contextId: null })
  assert.equal(first.status, 200)
  assert.match(first.headers.get('content-type'), /^text\/event-stream\b/)
  assert.equal(first.headers.get('cache-control'), 'no-store, no-transform')
  assert.equal(first.headers.get('x-accel-buffering'), 'no')

  const events = parseSseText(await first.text())
  assert.deepEqual(events.filter((e) => e.event === 'delta').map((e) => e.data.text), ['Appuyez sur ', 'Tab.'])
  const done = events.find((e) => e.event === 'done')
  assert.equal(done.data.reply, 'Appuyez sur Tab.')
  assert.equal(typeof done.data.contextId, 'string')
  assert.equal(create.mock.calls[0].arguments[0].stream, true)

  create.mock.mockImplementationOnce(async () => streamOf([
    { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Entrée valide.' } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction: { status: 'completed' } },
  ]))
  const second = await postStream(request, { message: 'Et pour valider ?', contextId: done.data.contextId })
  assert.equal(second.status, 200)
  const secondEvents = parseSseText(await second.text())
  assert.equal(secondEvents.at(-1).data.reply, 'Entrée valide.')
  assert.deepEqual(create.mock.calls[1].arguments[0].input, [
    user('Comment naviguer ?'),
    { type: 'thought', signature: 'sig-1' },
    answer('Appuyez sur Tab.'),
    user('Et pour valider ?'),
  ])
})

test('Luma diffuse les appels de fonctions fragmentés en SSE et gère les erreurs en cours de flux', async (t) => {
  const create = t.mock.fn(async () => streamOf([
    { event_type: 'step.start', index: 0, step: { type: 'function_call', id: 'c1', name: 'set_theme', arguments: {} } },
    { event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: '{"theme":' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: '"dark"}' } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction: { status: 'requires_action' } },
  ]))
  const gemini = createGeminiClient({ apiKey: 'fictive', client: { interactions: { create } } })
  const { request } = await startBackend(t, {}, gemini)

  // Une erreur de validation avant flux reste une réponse HTTP JSON classique.
  const invalid = await postStream(request, { message: ' ' })
  assert.equal(invalid.status, 400)
  assert.match(invalid.headers.get('content-type'), /^application\/json\b/)

  const toolRes = await postStream(request, { message: 'Passe en sombre', contextId: null })
  assert.equal(toolRes.status, 200)
  const toolEvents = parseSseText(await toolRes.text())
  assert.equal(toolEvents.length, 1)
  assert.equal(toolEvents[0].event, 'done')
  assert.deepEqual(toolEvents[0].data.actions, [{ name: 'set_theme', theme: 'dark' }])

  // Arguments JSON invalides avant en-tête SSE -> HTTP 502.
  create.mock.mockImplementationOnce(async () => streamOf([
    { event_type: 'step.start', index: 0, step: { type: 'function_call', id: 'c2', name: 'set_theme', arguments: {} } },
    { event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: '{invalide' } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction: { status: 'requires_action' } },
  ]))
  const badArgs = await postStream(request, { message: 'Passe en sombre' })
  assert.equal(badArgs.status, 502)

  // Erreur survenant après un premier fragment -> événement SSE error sans fuite interne.
  create.mock.mockImplementationOnce(async () => streamOf([
    { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Début ' } },
    { event_type: 'error', error: { code: 'gateway_timeout', message: 'détail interne' } },
  ]))
  const midError = await postStream(request, { message: 'Explique' })
  assert.equal(midError.status, 200)
  const midEvents = parseSseText(await midError.text())
  assert.deepEqual(midEvents, [
    { event: 'delta', data: { text: 'Début ' } },
    { event: 'error', data: { status: 504, error: 'Luma est temporairement indisponible.' } },
  ])
})
