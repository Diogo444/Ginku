import { GoogleGenAI } from '@google/genai'
import { lumaInstruction, lumaScopeReply } from '../config/luma.config.js'
import { HttpError } from '../core/http-error.js'
import { createGeminiScopeGuard } from './gemini.scope.js'

function formatAppearance(appearance) {
  const parts = [`thème=${appearance.theme}`, `contraste=${appearance.highContrast}`]
  if (appearance.custom) {
    const groupedColors = new Map()
    for (const [role, color] of Object.entries(appearance.colors)) {
      const roles = groupedColors.get(color) ?? []
      roles.push(role)
      groupedColors.set(color, roles)
    }
    const colors = [...groupedColors].map(([color, roles]) => roles.join('/') + '=' + color).join(' ')
    parts.push(`couleurs=${colors}`)
  }
  const style = Object.entries(appearance.style ?? {}).map(([role, value]) => role + '=' + value).join(' ')
  if (style) parts.push(`styles=${style}`)
  const scoped = Object.entries(appearance.scopedStyles ?? {}).flatMap(([scope, targets]) =>
    Object.entries(targets).map(([target, patch]) => `${scope}.${target}=${JSON.stringify(patch)}`),
  ).join(' ')
  if (scoped) parts.push(`surcharges=${scoped}`)
  return `[Apparence actuelle : ${parts.join(', ')}]`
}

function attachAppearance(input, appearance) {
  if (!appearance) return input
  const summary = formatAppearance(appearance)
  if (typeof input === 'string') return `${summary}\n${input}`
  if (!Array.isArray(input) || !input.length) return input
  const next = input.slice()
  const last = next.at(-1)
  if (last?.type === 'user_input' && Array.isArray(last.content)) {
    next[next.length - 1] = {
      ...last,
      content: [{ type: 'text', text: summary }, ...last.content],
    }
    return next
  }
  return [...next, { type: 'user_input', content: [{ type: 'text', text: summary }] }]
}

function buildRequestParams(input, tools, appearance, stream) {
  const hasTools = Array.isArray(tools) && tools.length > 0
  return {
    model: 'gemini-3.5-flash-lite',
    input: attachAppearance(input, appearance),
    // system_instruction reste strictement statique pour préserver le cache implicite Gemini.
    system_instruction: lumaInstruction,
    ...(hasTools ? { tools } : {}),
    store: false,
    ...(stream ? { stream: true } : {}),
    generation_config: {
      thinking_level: 'minimal',
      max_output_tokens: 512,
      ...(hasTools ? { tool_choice: 'auto' } : {}),
    },
  }
}

const REQUEST_TIMEOUT_MS = 15_000

function mapGeminiError(error, logger) {
  // Les erreurs brutes du SDK peuvent contenir des données de la requête.
  const timeout = error?.name === 'APIConnectionTimeoutError' ||
    error?.name === 'RequestTimeoutError' ||
    error?.name === 'TimeoutError' ||
    error?.status === 504 ||
    error?.code === 'gateway_timeout' ||
    error?.code === 'deadline_exceeded'
  const overloaded = error?.status === 429 ||
    error?.status === 503 ||
    error?.code === 'resource_exhausted' ||
    error?.code === 'unavailable'
  const status = timeout ? 504 : overloaded ? 503 : 502
  logger.error('[gemini] Échec de la requête', { status, upstreamStatus: error?.status ?? null })
  return new HttpError(status, 'Luma est temporairement indisponible.')
}

  // system_instruction statique ; l'apparence est injectée dans le tour courant.

/** Reconstruit les étapes complètes d’un flux Interactions API (interaction.completed ne les renvoie pas). */
function finalizeStreamSteps(stepMap, logger) {
  const ordered = [...stepMap.entries()].sort(([a], [b]) => a - b).map(([, entry]) => entry)
  const steps = []
  for (const entry of ordered) {
    if (entry.type === 'thought') {
      steps.push(entry.signature ? { type: 'thought', signature: entry.signature } : { type: 'thought' })
    } else if (entry.type === 'model_output') {
      steps.push({ type: 'model_output', content: [{ type: 'text', text: entry.text }] })
    } else if (entry.type === 'function_call') {
      let args = entry.arguments ?? {}
      if (entry.rawArguments) {
        try {
          args = JSON.parse(entry.rawArguments)
        } catch {
          logger.error('[gemini] Arguments de fonction JSON invalides dans le flux')
          throw new HttpError(502, 'Luma n’a pas pu fournir une réponse complète.')
        }
      }
      steps.push({ type: 'function_call', id: entry.id, name: entry.name, arguments: args })
    }
  }
  return steps
}

function extractOutputText(steps) {
  let reply = ''
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].type !== 'model_output') break
    const text = (steps[i].content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('')
    reply = text + reply
  }
  return reply.trim()
}

/** Interactions sans stockage chez Gemini. L’historique fourni reste sous le contrôle de Ginku. */
export function createGeminiClient({ apiKey, logger = console, client }) {
  if (!apiKey) return null
  const sdk = client ?? new GoogleGenAI({ apiKey })
  // Decisions est réservé à v1beta ; la génération conserve sa version d’API.
  const scopeSdk = client ?? new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } })
  const checkScope = createGeminiScopeGuard(scopeSdk, (error) => mapGeminiError(error, logger))

  async function guardResult(input, result, options) {
    if (await checkScope(input, result, options)) return result
    // Ni texte rejeté, ni action, ni signature ne doivent rejoindre l’historique.
    return {
      reply: lumaScopeReply,
      steps: [{ type: 'model_output', content: [{ type: 'text', text: lumaScopeReply }] }],
      scopeRejected: true,
    }
  }

  async function generate(input, tools, appearance) {
    let interaction
    try {
      interaction = await sdk.interactions.create(
        buildRequestParams(input, tools, appearance, false),
        { timeout_ms: REQUEST_TIMEOUT_MS, retries: { strategy: 'none' } },
      )
    } catch (error) {
      throw mapGeminiError(error, logger)
    }

    const steps = interaction.steps ?? []
    const calls = steps.filter((step) => step.type === 'function_call')
    if (interaction.status === 'requires_action' && calls.length) {
      return guardResult(input, { calls, steps })
    }
    const reply = interaction.output_text?.trim()
    if (interaction.status !== 'completed' || calls.length || !reply) {
      logger.error('[gemini] Réponse incomplète ou vide')
      throw new HttpError(502, 'Luma n’a pas pu fournir une réponse complète.')
    }
    return guardResult(input, { reply, steps })
  }

  /** Reconstruit les étapes ; ne libère le texte qu’après le contrôle de périmètre. */
  async function generateStream(input, tools, appearance, { onDelta, signal } = {}) {
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
    const stepMap = new Map()
    let finalStatus = null

    try {
      const stream = await sdk.interactions.create(
        buildRequestParams(input, tools, appearance, true),
        { timeout_ms: REQUEST_TIMEOUT_MS, retries: { strategy: 'none' }, signal: requestSignal },
      )
      for await (const event of stream) {
        if (signal?.aborted) return null
        if (event.event_type === 'step.start' && event.step) {
          const index = event.index ?? stepMap.size
          const { type } = event.step
          if (type === 'thought') {
            stepMap.set(index, { type, signature: event.step.signature ?? null })
          } else if (type === 'model_output') {
            stepMap.set(index, { type, text: '' })
          } else if (type === 'function_call') {
            stepMap.set(index, {
              type,
              id: event.step.id,
              name: event.step.name,
              arguments: event.step.arguments ?? {},
              rawArguments: '',
            })
          }
        } else if (event.event_type === 'step.delta' && event.delta) {
          const entry = stepMap.get(event.index)
          if (!entry) continue
          if (event.delta.type === 'text' && entry.type === 'model_output' && typeof event.delta.text === 'string') {
            entry.text += event.delta.text
          } else if (event.delta.type === 'thought_signature' && entry.type === 'thought' && typeof event.delta.signature === 'string') {
            entry.signature = event.delta.signature
          } else if (event.delta.type === 'arguments_delta' && entry.type === 'function_call' && typeof event.delta.arguments === 'string') {
            entry.rawArguments += event.delta.arguments
          }
        } else if (event.event_type === 'interaction.completed') {
          finalStatus = event.interaction?.status ?? null
        } else if (event.event_type === 'error') {
          throw mapGeminiError(event.error, logger)
        }
      }
    } catch (error) {
      if (signal?.aborted && !timeoutSignal.aborted) return null
      if (error instanceof HttpError) throw error
      throw mapGeminiError(error, logger)
    }

    if (signal?.aborted) return null
    const steps = finalizeStreamSteps(stepMap, logger)
    const calls = steps.filter((step) => step.type === 'function_call')
    if (finalStatus === 'requires_action' && calls.length) {
      const result = await guardResult(input, { calls, steps }, { signal })
      return signal?.aborted ? null : result
    }
    const reply = extractOutputText(steps)
    if (finalStatus !== 'completed' || calls.length || !reply) {
      logger.error('[gemini] Réponse incomplète ou vide')
      throw new HttpError(502, 'Luma n’a pas pu fournir une réponse complète.')
    }
    const result = await guardResult(input, { reply, steps }, { signal })
    if (signal?.aborted) return null
    // Un seul fragment validé : aucune donnée partielle ne peut contourner le contrôle.
    if (!result.scopeRejected) onDelta?.(result.reply)
    return result
  }

  return { generate, generateStream }
}
