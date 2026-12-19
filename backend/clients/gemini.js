import { GoogleGenAI } from '@google/genai'
import { lumaInstruction } from '../config/luma.config.js'
import { HttpError } from '../core/http-error.js'

/** Chaque appel est indépendant. Aucun historique ni nouvelle tentative facturable. */
export function createGeminiClient({ apiKey, logger = console, client }) {
  if (!apiKey) return null
  const sdk = client ?? new GoogleGenAI({ apiKey })

  async function generateText(input) {
    let interaction
    try {
      interaction = await sdk.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input,
        system_instruction: lumaInstruction,
        store: false,
        generation_config: { thinking_level: 'minimal', max_output_tokens: 256 },
      }, { timeout_ms: 15_000, retries: { strategy: 'none' } })
    } catch (error) {
      // Les erreurs brutes du SDK peuvent contenir des données de la requête.
      const timeout = error.name === 'APIConnectionTimeoutError' || error.status === 504
      const status = timeout ? 504 : error.status === 429 || error.status === 503 ? 503 : 502
      logger.error('[gemini] Échec de la requête', { status, upstreamStatus: error.status })
      throw new HttpError(status, 'Luma est temporairement indisponible.')
    }

    const reply = interaction.output_text?.trim()
    if (interaction.status !== 'completed' || !reply) {
      logger.error('[gemini] Réponse incomplète ou vide')
      throw new HttpError(502, 'Luma n’a pas pu fournir une réponse complète.')
    }
    return reply
  }

  return { generateText }
}
