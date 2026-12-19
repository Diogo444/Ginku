import { HttpError } from '../../core/http-error.js'

const instruction = `Tu es Luma, l’assistante accessibilité du site de transports Ginku.
Aide à utiliser le site au clavier, avec un lecteur d’écran ou d’autres aides techniques.
Réponds en français simple et concis, en texte brut. Donne une étape par ligne si utile.
Tu ne vois pas l’écran et n’as pas de données en direct. N’invente ni menus ni horaires.
Si nécessaire, pose une question précise. Pour un autre sujet, rappelle ton rôle.`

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
    return gemini.generateText(input, instruction)
  }

  return { ask }
}
