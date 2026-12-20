// Schéma commun aux paramètres Gemini et à la validation des valeurs reçues.
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum })
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum })
const weight = { type: 'integer', enum: [400, 500, 600, 700] }
const pixels = integer(12, 28)
const properties = {
  fontFamily: { type: 'string', enum: ['inter', 'system', 'serif', 'monospace'] },
  textSize: pixels, headingSize: integer(18, 40),
  secondaryTextSize: integer(10, 24), scheduleTextSize: integer(12, 32),
  stopTextSize: integer(12, 32), destinationTextSize: pixels,
  textWeight: weight,
  lineHeight: number(1.2, 2.2), letterSpacing: number(0, 3),
  buttonTextSize: pixels, buttonWeight: weight, buttonHeight: integer(44, 72), buttonRadius: integer(0, 36),
  linkSize: pixels, linkWeight: weight, underlineLinks: { type: 'boolean' },
  iconSize: integer(16, 40), navigationIconSize: integer(16, 40), navigationTextSize: integer(10, 22),
  fieldHeight: integer(44, 72), fieldRadius: integer(0, 36), fieldTextSize: pixels,
}

export function isStylePatch(style) {
  return !!style && typeof style === 'object' && !Array.isArray(style) && Object.keys(style).length > 0 &&
    Object.entries(style).every(([role, value]) => {
      if (!Object.hasOwn(properties, role)) return false
      const schema = properties[role]
      if (schema.enum) return schema.enum.includes(value)
      if (schema.type === 'boolean') return typeof value === 'boolean'
      return Number.isFinite(value) && value >= schema.minimum && value <= schema.maximum &&
        (schema.type !== 'integer' || Number.isInteger(value))
    })
}

export const styleTools = [
  {
    type: 'function', name: 'set_interface_style',
    description: 'Modifie la typographie, les dimensions et la forme des éléments. Indique uniquement les propriétés demandées. Tailles, espacements et rayons en pixels ; lineHeight est un coefficient.',
    parameters: { type: 'object', properties: { style: { type: 'object', properties } }, required: ['style'] },
  },
  {
    type: 'function', name: 'reset_interface_style', description: 'Rétablit les tailles et styles d’origine.',
    parameters: { type: 'object', properties: {} },
  },
]
