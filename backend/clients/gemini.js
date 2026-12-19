import { GoogleGenAI } from '@google/genai'
import { lumaInstruction } from '../config/luma.config.js'
import { HttpError } from '../core/http-error.js'

function formatAppearance(appearance) {
  const groupedColors = new Map()
  for (const [role, color] of Object.entries(appearance.colors)) {
    const roles = groupedColors.get(color) ?? []
    roles.push(role)
    groupedColors.set(color, roles)
  }
  const colors = [...groupedColors].map(([color, roles]) => roles.join('/') + '=' + color).join(' ')
  const style = Object.entries(appearance.style ?? {}).map(([role, value]) => role + '=' + value).join(' ')
  // Les couleurs identiques sont groupées ; l'état courant complet reste disponible
  // pour les demandes relatives, sans répéter les mêmes codes dans chaque champ.
  return `\nÉtat actuel : thème=${appearance.theme}, contraste=${appearance.highContrast}, personnalisé=${appearance.custom}. Couleurs : ${colors}.` +
    (style ? ' Styles : ' + style + '.' : '')
}

/** Interactions sans stockage chez Gemini. L’historique fourni reste sous le contrôle de Ginku. */
export function createGeminiClient({ apiKey, logger = console, client }) {
  if (!apiKey) return null
  const sdk = client ?? new GoogleGenAI({ apiKey })

  async function generate(input, tools, appearance) {
    let interaction
    try {
      interaction = await sdk.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input,
        system_instruction: appearance
          ? lumaInstruction + formatAppearance(appearance)
          : lumaInstruction,
        tools,
        store: false,
        generation_config: { thinking_level: 'minimal', max_output_tokens: 512, tool_choice: 'auto' },
      }, { timeout_ms: 15_000, retries: { strategy: 'none' } })
    } catch (error) {
      // Les erreurs brutes du SDK peuvent contenir des données de la requête.
      const timeout = error.name === 'APIConnectionTimeoutError' || error.status === 504
      const status = timeout ? 504 : error.status === 429 || error.status === 503 ? 503 : 502
      logger.error('[gemini] Échec de la requête', { status, upstreamStatus: error.status })
      throw new HttpError(status, 'Luma est temporairement indisponible.')
    }

    const steps = interaction.steps ?? []
    const calls = steps.filter((step) => step.type === 'function_call')
    if (interaction.status === 'requires_action' && calls.length) {
      return { calls, steps }
    }
    const reply = interaction.output_text?.trim()
    if (interaction.status !== 'completed' || calls.length || !reply) {
      logger.error('[gemini] Réponse incomplète ou vide')
      throw new HttpError(502, 'Luma n’a pas pu fournir une réponse complète.')
    }
    return { reply, steps }
  }

  return { generate }
}
