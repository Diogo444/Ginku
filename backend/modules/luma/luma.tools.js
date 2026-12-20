import { HttpError } from '../../core/http-error.js'
import { colorTools, isColorPatch } from './luma.colors.js'
import { styleTools, isStylePatch } from './luma.styles.js'
import { scopedStyleTools, isScopedChanges, isScopedReset } from './luma.scopes.js'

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
  ...colorTools,
  ...styleTools,
  ...scopedStyleTools,
]

/** Valide tout le lot avant de transmettre les actions locales au frontend. */
export function getLocalActions(calls) {
  const actions = []
  const seen = new Set()
  const ids = new Set()
  const invalid = () => new HttpError(502, 'Luma n’a pas pu identifier les réglages à appliquer.')
  for (const { id, name, arguments: args } of calls) {
    if (typeof id !== 'string' || !id || ids.has(id) || seen.has(name) ||
      !args || typeof args !== 'object' || Array.isArray(args)) throw invalid()

    const keys = Object.keys(args).length
    if (name === 'set_theme' && keys === 1 && ['light', 'dark'].includes(args.theme)) {
      actions.push({ name, theme: args.theme })
    } else if (name === 'set_high_contrast' && keys === 1 && typeof args.enabled === 'boolean') {
      actions.push({ name, enabled: args.enabled })
    } else if (name === 'set_theme_colors' && keys === 1 && isColorPatch(args.colors)) {
      actions.push({ name, colors: args.colors })
    } else if (name === 'reset_theme_colors' && keys === 0) {
      actions.push({ name })
    } else if (name === 'set_interface_style' && keys === 1 && isStylePatch(args.style)) {
      actions.push({ name, style: args.style })
    } else if (name === 'reset_interface_style' && keys === 0) {
      actions.push({ name })
    } else if (name === 'set_scoped_style' && keys === 1 && isScopedChanges(args.changes)) {
      actions.push({ name, changes: args.changes })
    } else if (name === 'reset_scoped_style' && isScopedReset(args)) {
      actions.push({ name, ...(args.scope ? { scope: args.scope } : {}), ...(args.target ? { target: args.target } : {}) })
    } else {
      throw invalid()
    }
    seen.add(name)
    ids.add(id)
  }
  if (seen.has('set_theme_colors') && seen.has('reset_theme_colors')) throw invalid()
  if (seen.has('set_interface_style') && seen.has('reset_interface_style')) throw invalid()
  if (seen.has('set_scoped_style') && seen.has('reset_scoped_style')) throw invalid()
  return actions
}
