import { HttpError } from '../../core/http-error.js'
import { getLocalActions, lumaTools } from './luma.tools.js'

export function createLumaService(gemini) {
  // Budget global par processus, indépendant des en-têtes transmis par le proxy.
  let resetAt = 0
  let requests = 0

  async function ask(message) {
    const input = typeof message === 'string' ? message.trim() : ''
    if (!input || input.length > 1000) {
      throw new HttpError(400, 'Le message doit contenir entre 1 et 1 000 caractères.')
    }
    if (!gemini) throw new HttpError(503, 'Luma est indisponible.')

    const now = Date.now()
    if (now >= resetAt) {
      resetAt = now + 60_000
      requests = 0
    }
    if (++requests > 20) throw new HttpError(429, 'Trop de demandes. Réessayez dans une minute.')
    const { reply, calls } = await gemini.generate(input, lumaTools)
    if (!calls) return { reply }

    // Ces outils terminent l'interaction : seul l'appareil connaît le résultat
    // de l'écriture. Le frontend fournit la confirmation sans second appel Gemini.
    return {
      reply: 'Vous pouvez modifier ces réglages dans Ginku.',
      actions: getLocalActions(calls),
    }
  }

  return { ask }
}
