import { HttpError } from '../../core/http-error.js'

export const lumaTools = [
  {
    type: 'function',
    name: 'set_theme',
    description: 'Applique le thème clair ou sombre de Ginku à la demande de l’utilisateur.',
    parameters: {
      type: 'object',
      properties: {
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Thème souhaité : light (clair) ou dark (sombre).' },
      },
      required: ['theme'],
    },
  },
  {
    type: 'function',
    name: 'set_high_contrast',
    description: 'Active ou désactive le contraste élevé de Ginku à la demande de l’utilisateur.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true pour activer le contraste élevé, false pour le désactiver.' },
      },
      required: ['enabled'],
    },
  },
]

/** Valide tout le lot avant de transmettre les actions locales au frontend. */
export function getLocalActions(calls) {
  const actions = []
  const seen = new Set()
  const ids = new Set()
  const invalid = () => new HttpError(502, 'Luma n’a pas pu identifier les réglages à appliquer.')
  for (const { id, name, arguments: args } of calls) {
    if (typeof id !== 'string' || !id || ids.has(id) || seen.has(name) ||
      !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).length !== 1) throw invalid()

    if (name === 'set_theme' && ['light', 'dark'].includes(args.theme)) {
      actions.push({ name, theme: args.theme })
    } else if (name === 'set_high_contrast' && typeof args.enabled === 'boolean') {
      actions.push({ name, enabled: args.enabled })
    } else {
      throw invalid()
    }
    seen.add(name)
    ids.add(id)
  }
  return actions
}
