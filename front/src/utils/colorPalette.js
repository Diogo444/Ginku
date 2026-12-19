import { contrastRatio, luminance, readableColor } from './colorContrast.js'

export const colorLabels = {
  background: 'Fond de page', surface: 'Cartes et panneaux', text: 'Texte principal',
  surfaceText: 'Texte des cartes', heading: 'Titres', secondaryText: 'Texte secondaire',
  button: 'Boutons principaux', buttonText: 'Texte des boutons',
  secondaryButton: 'Boutons secondaires', secondaryButtonText: 'Texte des boutons secondaires',
  input: 'Champs de saisie', inputText: 'Texte des champs', placeholder: 'Texte indicatif des champs',
  link: 'Liens', icon: 'Icônes', accent: 'Accent et sélection', border: 'Bordures', focus: 'Indicateur de focus',
  navigation: 'Barre de navigation', navigationText: 'Texte de navigation', navigationIcon: 'Icônes de navigation',
}
const legacyRoles = ['background', 'surface', 'text', 'surfaceText', 'secondaryText', 'button', 'buttonText', 'accent', 'border', 'navigation', 'navigationText']
export const isHexColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
export function isColorPatch(colors) {
  return !!colors && typeof colors === 'object' && !Array.isArray(colors) &&
    Object.keys(colors).length > 0 &&
    Object.entries(colors).every(([role, value]) => Object.hasOwn(colorLabels, role) && isHexColor(value))
}
const isLegacyPalette = (colors) => isColorPatch(colors) && Object.keys(colors).length === legacyRoles.length && legacyRoles.every((role) => Object.hasOwn(colors, role))
export const isCompletePalette = (colors) => isColorPatch(colors) && Object.keys(colors).length === Object.keys(colorLabels).length

export function defaultPalette(dark) {
  const text = dark ? '#F3F4F6' : '#111827'
  const surface = dark ? '#27272A' : '#FFFFFF'
  const accent = dark ? '#FFA6B7' : '#C52D45'
  return {
    background: dark ? '#18181B' : '#F8FAFC', surface, text, surfaceText: text, heading: text,
    secondaryText: dark ? '#D1D5DB' : '#4B5563',
    button: '#C52D45', buttonText: '#FFFFFF', secondaryButton: dark ? '#3F3F46' : '#F1F5F9', secondaryButtonText: text,
    input: surface, inputText: text, placeholder: dark ? '#D1D5DB' : '#4B5563',
    link: accent, icon: accent, accent, border: dark ? '#9CA3AF' : '#6B7280', focus: accent,
    navigation: surface, navigationText: text, navigationIcon: accent,
  }
}

const pairs = [
  ['background', 'text'], ['surface', 'surfaceText'], ['button', 'buttonText'],
  ['secondaryButton', 'secondaryButtonText'], ['input', 'inputText'], ['navigation', 'navigationText'],
]
const extraPairs = [
  ['background', 'heading', 4.5], ['background', 'secondaryText', 4.5],
  ['background', 'link', 4.5], ['background', 'icon', 3], ['background', 'accent', 4.5],
  ['background', 'border', 3], ['background', 'focus', 3],
  ['input', 'placeholder', 4.5], ['navigation', 'navigationIcon', 3],
]

/** Réutilise les surfaces claires/sombres existantes pour éviter des aplats gris
 * à la limite du contraste. Si aucune surface douce ne convient, corrige sa teinte. */
function complementarySurface(role, original, foreground) {
  const preferDark = luminance(foreground) > 0.18
  const preferred = defaultPalette(preferDark)[role]
  if (contrastRatio(preferred, foreground) >= 4.5) return preferred
  const alternative = defaultPalette(!preferDark)[role]
  if (contrastRatio(alternative, foreground) >= 4.5) return alternative
  return readableColor(original, foreground)
}

function correctedForeground(role, color, background, minimum, explicit) {
  if (contrastRatio(color, background) >= minimum) return color
  // Les couleurs de départ de Ginku basculent vers leur équivalent clair/sombre
  // lorsqu'elles n'ont pas été explicitement personnalisées.
  const defaults = [defaultPalette(false)[role], defaultPalette(true)[role]]
  if (!explicit && defaults.includes(color)) {
    const matching = defaults.find((candidate) => contrastRatio(candidate, background) >= minimum)
    if (matching) return matching
  }
  return readableColor(color, background, minimum)
}

export function resolvePalette(base, patch) {
  const changed = Object.fromEntries(Object.entries(patch).map(([role, color]) => [role, color.toUpperCase()]))
  if (Object.hasOwn(changed, 'text')) {
    changed.surfaceText ??= changed.text
    changed.navigationText ??= changed.text
    changed.inputText ??= changed.text
    changed.heading ??= changed.text
  }
  const requested = { ...base, ...changed }
  const colors = { ...requested }
  for (const [background, foreground] of pairs) {
    if (Object.hasOwn(changed, foreground) && !Object.hasOwn(changed, background) &&
      contrastRatio(colors[background], colors[foreground]) < 4.5) {
      colors[background] = complementarySurface(background, colors[background], colors[foreground])
    }
    colors[foreground] = correctedForeground(foreground, colors[foreground], colors[background], 4.5, Object.hasOwn(changed, foreground))
  }
  for (const [background, foreground, minimum] of extraPairs) {
    colors[foreground] = correctedForeground(foreground, colors[foreground], colors[background], minimum, Object.hasOwn(changed, foreground))
  }
  const adjustments = Object.keys(colors).filter((role) => colors[role] !== requested[role])
  const changedColors = Object.fromEntries(Object.keys(colors).filter((role) =>
    Object.hasOwn(changed, role) || colors[role] !== base[role],
  ).map((role) => [role, colors[role]]))
  return { colors, adjustments, changedColors }
}

/** Migration des palettes déjà créées avant la séparation des éléments. */
export function restorePalette(colors, dark) {
  if (isCompletePalette(colors)) return resolvePalette(defaultPalette(dark), colors).colors
  if (!isLegacyPalette(colors)) return null
  return resolvePalette(defaultPalette(dark), {
    ...colors, heading: colors.text, input: colors.surface, inputText: colors.surfaceText,
    link: colors.accent, icon: colors.accent, navigationIcon: colors.accent, focus: colors.accent,
  }).colors
}

/** Variantes lisibles par surface : une couleur globale ne peut pas convenir
 * à tous les fonds lorsqu'ils sont personnalisés indépendamment. */
export function paletteVariables(colors) {
  const variables = {}
  const kebab = (role) => role.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
  for (const [role, color] of Object.entries(colors)) variables['--custom-' + kebab(role)] = color
  for (const surface of ['surface', 'navigation']) {
    for (const [role, minimum] of [['secondaryText', 4.5], ['accent', 4.5], ['heading', 4.5], ['link', 4.5], ['icon', 3], ['border', 3], ['focus', 3]]) {
      if (surface === 'navigation' && role === 'icon') continue
      variables[`--custom-${surface}-${kebab(role)}`] = readableColor(colors[role], colors[surface], minimum)
    }
  }
  variables['--custom-button-icon'] = readableColor(colors.icon, colors.button, 3)
  variables['--custom-secondary-button-icon'] = readableColor(colors.icon, colors.secondaryButton, 3)
  variables['--custom-input-border'] = readableColor(colors.border, colors.input, 3)
  return variables
}

export function isReadablePalette(colors) {
  if (isLegacyPalette(colors)) return [
    ['background', 'text'], ['surface', 'surfaceText'], ['button', 'buttonText'],
    ['navigation', 'navigationText'], ['background', 'secondaryText'], ['background', 'accent'],
  ].every(([bg, fg]) => contrastRatio(colors[bg], colors[fg]) >= 4.5) &&
    contrastRatio(colors.background, colors.border) >= 3
  return isCompletePalette(colors) && pairs.every(([bg, fg]) => contrastRatio(colors[bg], colors[fg]) >= 4.5) &&
    extraPairs.every(([bg, fg, minimum]) => contrastRatio(colors[bg], colors[fg]) >= minimum)
}
