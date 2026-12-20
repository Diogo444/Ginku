import { randomUUID } from 'node:crypto'
import { HttpError } from '../../core/http-error.js'
import { isColorPatch } from './luma.colors.js'
import { isStylePatch } from './luma.styles.js'
import { isScopedStylesMap } from './luma.scopes.js'

const CONTEXT_TTL = 30 * 60_000
const MAX_CONTEXTS = 256
const MAX_TURNS = 20
const MAX_CONTEXT_BYTES = 128 * 1024
const CONTEXT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function userStep(message) {
  return { type: 'user_input', content: [{ type: 'text', text: message }] }
}

function functionResults(calls, results) {
  if (!Array.isArray(results) || results.length !== calls.length) {
    throw new HttpError(400, 'Les résultats des réglages sont incomplets.')
  }
  return calls.map((call, index) => {
    const result = results[index]
    const colorAction = ['set_theme_colors', 'reset_theme_colors'].includes(call.name)
    const styleAction = ['set_interface_style', 'reset_interface_style'].includes(call.name)
    const scopedAction = ['set_scoped_style', 'reset_scoped_style'].includes(call.name)
    const allowed = call.name === 'set_high_contrast' ? ['saved', 'failed'] : ['saved', 'unsaved']
    if (!result || result.name !== call.name || !allowed.includes(result.status) ||
      Object.keys(result).length !== (colorAction ? 4 : styleAction || scopedAction ? 3 : 2) ||
      colorAction && (!isColorPatch(result.colors) || typeof result.visible !== 'boolean') ||
      styleAction && (!result.style || typeof result.style !== 'object' || Array.isArray(result.style) ||
        (call.name === 'set_interface_style' ? !isStylePatch(result.style) : Object.keys(result.style).length !== 0)) ||
      scopedAction && !isScopedStylesMap(result.scopes)) {
      throw new HttpError(400, 'Le résultat du réglage est invalide.')
    }
    return {
      type: 'function_result',
      name: call.name,
      call_id: call.id,
      result: [{
        type: 'text',
        text: JSON.stringify({
          ...(!colorAction && !styleAction && !scopedAction ? call.arguments : {}),
          applied: result.status !== 'failed',
          saved: result.status === 'saved',
          ...(colorAction ? { resolvedColors: result.colors, visible: result.visible } : {}),
          ...(styleAction ? { style: result.style } : {}),
          ...(scopedAction ? { scopedStyles: result.scopes } : {}),
        }),
      }],
    }
  })
}

/** Historiques privés, temporaires et bornés, indexés par un identifiant opaque.
 * Chaque réponse crée un nouvel instantané. Une requête perdue ou répétée peut
 * reprendre l'ancien instantané sans ajouter deux fois le même message.
 */
export function createConversationStore() {
  const contexts = new Map()

  function remove(id) {
    clearTimeout(contexts.get(id)?.timer)
    contexts.delete(id)
  }

  function resume(id, results = []) {
    if (id == null) {
      functionResults([], results)
      return []
    }
    if (typeof id !== 'string' || !CONTEXT_ID.test(id)) {
      throw new HttpError(400, 'Identifiant de conversation invalide.')
    }
    const context = contexts.get(id)
    if (!context || context.expiresAt <= Date.now()) {
      remove(id)
      throw new HttpError(409, 'La mémoire de Luma a expiré. Commencez une nouvelle conversation.')
    }
    const completed = functionResults(context.calls, results)
    const turns = context.turns.slice()
    // Les signatures et appels Gemini restent intacts ; on ajoute les résultats
    // réellement obtenus sur l’appareil avant le prochain message de l’utilisateur.
    turns[turns.length - 1] = [...turns.at(-1), ...completed]
    return turns.slice(-(MAX_TURNS - 1))
  }

  function remember(turns, calls) {
    const recent = turns.slice(-MAX_TURNS)
    while (recent.length > 1 && Buffer.byteLength(JSON.stringify(recent)) > MAX_CONTEXT_BYTES) {
      recent.shift()
    }
    if (Buffer.byteLength(JSON.stringify(recent)) > MAX_CONTEXT_BYTES) {
      throw new HttpError(502, 'Luma n’a pas pu conserver le dernier échange.')
    }
    if (contexts.size >= MAX_CONTEXTS) remove(contexts.keys().next().value)
    const id = randomUUID()
    const timer = setTimeout(() => remove(id), CONTEXT_TTL).unref()
    contexts.set(id, { turns: recent, calls, expiresAt: Date.now() + CONTEXT_TTL, timer })
    return id
  }

  return { resume, remember }
}
