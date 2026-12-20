import { HttpError } from '../../core/http-error.js'
import { isStylePatch } from './luma.styles.js'
import { isScopedStylesMap } from './luma.scopes.js'

export { isHexColor }
const roles = [
  'background', 'surface', 'text', 'surfaceText', 'heading', 'secondaryText',
  'button', 'buttonText', 'secondaryButton', 'secondaryButtonText', 'input', 'inputText', 'placeholder',
  'link', 'icon', 'accent', 'border', 'focus', 'navigation', 'navigationText', 'navigationIcon',
]
const legacyRoles = ['background', 'surface', 'text', 'surfaceText', 'secondaryText', 'button', 'buttonText', 'accent', 'border', 'navigation', 'navigationText']
const isHexColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
export const isColorPatch = (colors) => !!colors && typeof colors === 'object' && !Array.isArray(colors) &&
  Object.keys(colors).length > 0 && Object.entries(colors).every(([role, value]) => roles.includes(role) && isHexColor(value))
export const isCompletePalette = (colors) => isColorPatch(colors) && (
  Object.keys(colors).length === roles.length ||
  (Object.keys(colors).length === legacyRoles.length && legacyRoles.every((role) => Object.hasOwn(colors, role)))
)

const descriptions = { text: 'Texte général', surface: 'Cartes', surfaceText: 'Texte des cartes', accent: 'Sélection', navigation: 'Fond de la barre basse' }
export const colorTools = [
  {
    type: 'function', name: 'set_theme_colors',
    description: 'Modifie les couleurs demandées. Ginku corrige le contraste.',
    parameters: {
      type: 'object',
      properties: { colors: {
        type: 'object', description: 'Couleurs #RRGGBB ; propriétés omises conservées.',
        properties: Object.fromEntries(roles.map((role) => [role, { type: 'string', ...(descriptions[role] ? { description: descriptions[role] } : {}) }])),
      } },
      required: ['colors'],
    },
  },
  { type: 'function', name: 'reset_theme_colors', description: 'Rétablit les couleurs d’origine.', parameters: { type: 'object', properties: {} } },
]

/** Uniquement des couleurs et états connus ; aucune donnée libre dans les consignes Gemini. */
export function validateAppearance(appearance) {
  if (appearance === undefined) return null
  const expectedKeys = 4 + (appearance.style !== undefined ? 1 : 0) + (appearance.scopedStyles !== undefined ? 1 : 0)
  if (!appearance || Object.keys(appearance).length !== expectedKeys ||
    !['light', 'dark'].includes(appearance.theme) || typeof appearance.highContrast !== 'boolean' ||
    typeof appearance.custom !== 'boolean' || !isCompletePalette(appearance.colors) ||
    (appearance.style !== undefined && (!appearance.style || Array.isArray(appearance.style) || typeof appearance.style !== 'object' ||
    (Object.keys(appearance.style).length && !isStylePatch(appearance.style)))) ||
    (appearance.scopedStyles !== undefined && !isScopedStylesMap(appearance.scopedStyles))) {
    throw new HttpError(400, 'Les informations d’apparence sont invalides.')
  }
  return {
    theme: appearance.theme,
    highContrast: appearance.highContrast,
    custom: appearance.custom,
    colors: appearance.colors,
    ...(appearance.style ? { style: appearance.style } : {}),
    ...(appearance.scopedStyles ? { scopedStyles: appearance.scopedStyles } : {}),
  }
}
