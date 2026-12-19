import { HttpError } from '../../core/http-error.js'
import { getLocalActions, lumaTools } from './luma.tools.js'
import { createConversationStore, userStep } from './luma.conversation.js'
import { validateAppearance } from './luma.colors.js'

export function createLumaService(gemini) {
  // Budget global par processus, indépendant des en-têtes transmis par le proxy.
  let resetAt = 0
  let requests = 0
  const conversations = createConversationStore()

  async function ask(message, contextId, actionResults, appearance) {
    const input = typeof message === 'string' ? message.trim() : ''
    if (!input || input.length > 1000) {
      throw new HttpError(400, 'Le message doit contenir entre 1 et 1 000 caractères.')
    }
    if (!gemini) throw new HttpError(503, 'Luma est indisponible.')

    // Un client ancien qui omet contextId peut toujours envoyer une question isolée.
    const withMemory = contextId !== undefined
    const previousTurns = conversations.resume(contextId, actionResults)
    const currentAppearance = validateAppearance(appearance)
    const currentInput = userStep(input)
    const now = Date.now()
    if (now >= resetAt) {
      resetAt = now + 60_000
      requests = 0
    }
    if (++requests > 20) throw new HttpError(429, 'Trop de demandes. Réessayez dans une minute.')
    const { reply, calls, steps } = await gemini.generate(
      withMemory ? [...previousTurns.flat(), currentInput] : input,
      lumaTools,
      currentAppearance,
    )

    // Le frontend confirme immédiatement les actions. Leurs résultats seront
    // transmis à Gemini avec le message suivant, sans appel supplémentaire.
    const response = calls ? {
      reply: 'Vous pouvez modifier ces réglages dans Ginku.',
      actions: getLocalActions(calls),
    } : { reply }
    if (withMemory) {
      if (!steps.length) throw new HttpError(502, 'Luma n’a pas pu conserver le dernier échange.')
      response.contextId = conversations.remember([...previousTurns, [currentInput, ...steps]], calls ?? [])
    }
    return response
  }

  return { ask }
}
