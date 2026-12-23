import { HttpError } from '../../core/http-error.js'
import { getLocalActions, lumaTools } from './luma.tools.js'
import { createConversationStore, userStep } from './luma.conversation.js'
import { validateAppearance } from './luma.colors.js'

export function createLumaService(gemini) {
  // Budget global par processus, indépendant des en-têtes transmis par le proxy.
  let resetAt = 0
  let requests = 0
  const conversations = createConversationStore()

  function prepareTurn(message, contextId, actionResults, appearance) {
    const isContinuation = message == null && contextId != null && Array.isArray(actionResults) && actionResults.length > 0
    const input = typeof message === 'string' ? message.trim() : ''
    if (!isContinuation && (!input || input.length > 1000)) {
      throw new HttpError(400, 'Le message doit contenir entre 1 et 1 000 caractères.')
    }
    if (!gemini) throw new HttpError(503, 'Luma est indisponible.')

    // Un client ancien qui omet contextId peut toujours envoyer une question isolée.
    const withMemory = contextId !== undefined
    const previousTurns = conversations.resume(contextId, actionResults)
    const currentAppearance = validateAppearance(appearance)
    const currentInput = isContinuation ? null : userStep(input)
    const now = Date.now()
    if (now >= resetAt) {
      resetAt = now + 60_000
      requests = 0
    }
    if (++requests > 20) throw new HttpError(429, 'Trop de demandes. Réessayez dans une minute.')
    return {
      payload: withMemory ? [...previousTurns.flat(), ...(currentInput ? [currentInput] : [])] : input,
      tools: isContinuation ? [] : lumaTools,
      withMemory,
      previousTurns,
      currentInput,
      currentAppearance,
    }
  }

  function finalizeTurn({ withMemory, previousTurns, currentInput }, { reply, calls, steps, scopeRejected }) {
    if (scopeRejected) {
      const response = { reply }
      if (withMemory) {
        // Conserve les résultats déjà validés, mais pas la demande hors périmètre.
        const safeTurns = previousTurns.length ? previousTurns : [[userStep('Présente ton rôle dans Ginku.'), ...steps]]
        response.contextId = conversations.remember(safeTurns, [])
      }
      return response
    }
    // Le frontend confirme immédiatement les actions. Leurs résultats sont ensuite
    // renvoyés à Gemini pour obtenir une réponse conversationnelle naturelle.
    const response = calls ? {
      reply: 'Réglages appliqués sur votre appareil.',
      actions: getLocalActions(calls),
    } : { reply }
    if (withMemory) {
      if (!steps.length) throw new HttpError(502, 'Luma n’a pas pu conserver le dernier échange.')
      const updatedTurns = currentInput
        ? [...previousTurns, [currentInput, ...steps]]
        : [...previousTurns.slice(0, -1), [...previousTurns.at(-1), ...steps]]
      response.contextId = conversations.remember(updatedTurns, calls ?? [])
    }
    return response
  }

  async function ask(message, contextId, actionResults, appearance) {
    const turn = prepareTurn(message, contextId, actionResults, appearance)
    const result = await gemini.generate(turn.payload, turn.tools, turn.currentAppearance)
    return finalizeTurn(turn, result)
  }

  async function askStream(message, contextId, actionResults, appearance, { onDelta, signal } = {}) {
    const turn = prepareTurn(message, contextId, actionResults, appearance)
    const result = await gemini.generateStream(turn.payload, turn.tools, turn.currentAppearance, { onDelta, signal })
    if (!result) return null
    return finalizeTurn(turn, result)
  }

  return { ask, askStream }
}
