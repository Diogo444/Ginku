import { isHexColor } from './luma.colors.js'

export const uiScopes = [
  'header',
  'favorites',
  'search',
  'stop',
  'nearby',
  'lines',
  'traffic',
  'vehicle',
  'profile',
  'luma',
  'navigation',
  'footer',
]

export const uiTargets = [
  'heading',
  'text',
  'secondaryText',
  'stop',
  'destination',
  'schedule',
  'button',
  'link',
  'input',
  'icon',
  'card',
]

const styleSchemas = {
  fontSize: { type: 'integer', minimum: 8, maximum: 96 },
  fontWeight: { type: 'integer', enum: [400, 500, 600, 700] },
  color: { type: 'string', description: 'Couleur du texte au format #RRGGBB.' },
  backgroundColor: { type: 'string', description: 'Couleur de fond au format #RRGGBB.' },
  borderWidth: { type: 'integer', minimum: 0, maximum: 16, description: 'Épaisseur du contour en pixels.' },
  borderStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted', 'double', 'none'], description: 'Style du contour.' },
  borderColor: { type: 'string', description: 'Couleur du contour au format #RRGGBB.' },
  borderRadius: { type: 'integer', minimum: 0, maximum: 72 },
  minHeight: { type: 'integer', minimum: 36, maximum: 140 },
  underline: { type: 'boolean' },
}

export function isScopedStylePatch(style) {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return false
  const entries = Object.entries(style)
  if (!entries.length) return false
  return entries.every(([prop, value]) => {
    if (!Object.hasOwn(styleSchemas, prop)) return false
    const schema = styleSchemas[prop]
    if (schema.enum) return schema.enum.includes(value)
    if (schema.type === 'boolean') return typeof value === 'boolean'
    if (schema.type === 'string') return isHexColor(value)
    return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum
  })
}

export function isScopedChanges(changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 10) return false
  const seen = new Set()
  return changes.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3) return false
    if (!uiScopes.includes(item.scope) || !uiTargets.includes(item.target)) return false
    const key = `${item.scope}.${item.target}`
    if (seen.has(key)) return false
    seen.add(key)
    return isScopedStylePatch(item.style)
  })
}

export function isScopedReset(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false
  const keys = Object.keys(args)
  if (keys.length === 0) return true
  if (keys.length === 1 && uiScopes.includes(args.scope)) return true
  if (keys.length === 2 && uiScopes.includes(args.scope) && uiTargets.includes(args.target)) return true
  return false
}

export function isScopedStylesMap(scopes) {
  if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) return false
  return Object.entries(scopes).every(([scope, targets]) => {
    if (!uiScopes.includes(scope) || !targets || typeof targets !== 'object' || Array.isArray(targets)) return false
    return Object.entries(targets).every(([target, style]) => uiTargets.includes(target) && isScopedStylePatch(style))
  })
}

export const scopedStyleTools = [
  {
    type: 'function',
    name: 'set_scoped_style',
    description: 'Modifie le style (taille, graisse, couleurs, contour borderWidth/borderStyle/borderColor, arrondi, hauteur, soulignement) d’éléments précis dans une zone/page donnée sans toucher au reste de l’application.',
    parameters: {
      type: 'object',
      properties: {
        changes: {
          type: 'array',
          description: 'Liste de 1 à 10 surcharges ciblées.',
          items: {
            type: 'object',
            properties: {
              scope: {
                type: 'string',
                enum: uiScopes,
                description: 'Zone : header, favorites (accueil favoris), search (recherche), stop (fiche arrêt), nearby (arrêts proches), lines (lignes), traffic (infos trafic), vehicle, profile, luma, navigation (barre basse), footer.',
              },
              target: {
                type: 'string',
                enum: uiTargets,
                description: 'Élément dans la zone : heading (titres), text, secondaryText, stop (noms d’arrêts), destination (destinations/lignes), schedule (horaires), button, link, input, icon, card.',
              },
              style: {
                type: 'object',
                properties: styleSchemas,
              },
            },
            required: ['scope', 'target', 'style'],
          },
        },
      },
      required: ['changes'],
    },
  },
  {
    type: 'function',
    name: 'reset_scoped_style',
    description: 'Rétablit les réglages d’origine pour un élément ciblé, une zone entière, ou toutes les surcharges locales.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: uiScopes, description: 'Optionnel : zone à réinitialiser.' },
        target: { type: 'string', enum: uiTargets, description: 'Optionnel (avec scope) : élément précis à réinitialiser.' },
      },
    },
  },
]
