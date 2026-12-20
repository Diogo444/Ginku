// Valeurs en pixels, sauf interligne et choix typographiques.
export const styleFields = {
  fontFamily: { label: 'Police', options: ['inter', 'system', 'serif', 'monospace'], default: 'inter' },
  textSize: { label: 'Taille du texte de base (px)', min: 12, max: 28, default: 16 },
  headingSize: { label: 'Taille des grands titres (px)', min: 18, max: 40, default: 24 },
  secondaryTextSize: { label: 'Taille du texte secondaire (px)', min: 10, max: 24, default: 12 },
  scheduleTextSize: { label: 'Taille des horaires (px)', min: 12, max: 32, default: 14 },
  stopTextSize: { label: 'Taille des noms d’arrêts (px)', min: 12, max: 32, default: 16 },
  destinationTextSize: { label: 'Taille des destinations et lignes (px)', min: 12, max: 28, default: 15 },
  textWeight: { label: 'Graisse du texte', options: [400, 500, 600, 700], default: 400 },
  lineHeight: { label: 'Interligne', min: 1.2, max: 2.2, step: 0.1, default: 1.5 },
  letterSpacing: { label: 'Espacement des lettres (px)', min: 0, max: 3, step: 0.1, default: 0 },
  buttonTextSize: { label: 'Texte des boutons (px)', min: 12, max: 28, default: 16 },
  buttonWeight: { label: 'Graisse des boutons', options: [400, 500, 600, 700], default: 600 },
  buttonHeight: { label: 'Hauteur minimale des boutons (px)', min: 44, max: 72, default: 44 },
  buttonRadius: { label: 'Arrondi des boutons (px)', min: 0, max: 36, default: 12 },
  linkSize: { label: 'Taille des liens (px)', min: 12, max: 28, default: 16 },
  linkWeight: { label: 'Graisse des liens', options: [400, 500, 600, 700], default: 400 },
  underlineLinks: { label: 'Souligner les liens', default: false },
  iconSize: { label: 'Taille des icônes (px)', min: 16, max: 40, default: 24 },
  navigationIconSize: { label: 'Icônes de navigation (px)', min: 16, max: 40, default: 24 },
  navigationTextSize: { label: 'Texte de navigation (px)', min: 10, max: 22, default: 10 },
  fieldHeight: { label: 'Hauteur minimale des champs (px)', min: 44, max: 72, default: 44 },
  fieldRadius: { label: 'Arrondi des champs (px)', min: 0, max: 36, default: 12 },
  fieldTextSize: { label: 'Texte des champs (px)', min: 12, max: 28, default: 16 },
}

export const defaultStyle = () => Object.fromEntries(Object.entries(styleFields).map(([name, field]) => [name, field.default]))

export function isStylePatch(style) {
  return !!style && typeof style === 'object' && !Array.isArray(style) && Object.keys(style).length > 0 &&
    Object.entries(style).every(([role, value]) => {
      if (!Object.hasOwn(styleFields, role)) return false
      const field = styleFields[role]
      if (field.options) return field.options.includes(value)
      if (typeof field.default === 'boolean') return typeof value === 'boolean'
      return Number.isFinite(value) && value >= field.min && value <= field.max && (field.step !== undefined || Number.isInteger(value))
    })
}

const fontFamilies = { inter: 'Inter, sans-serif', system: 'system-ui, sans-serif', serif: 'Georgia, serif', monospace: 'monospace' }
export function styleVariables(style) {
  const variables = Object.fromEntries(Object.entries(style).filter(([role]) => role !== 'underlineLinks').map(([role, value]) => {
    const name = '--ui-' + role.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
    const unit = ['textWeight', 'buttonWeight', 'linkWeight', 'lineHeight'].includes(role) ? '' : 'px'
    return [name, role === 'fontFamily' ? fontFamilies[value] : String(value) + unit]
  }))
  if (Object.hasOwn(style, 'textSize')) variables['--ui-text-scale'] = String(style.textSize / 16)
  return variables
}
