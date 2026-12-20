import { contrastRatio, readableColor } from './colorContrast.js'
import { isHexColor } from './colorPalette.js'

export const uiScopeLabels = {
  header: 'en-têtes',
  favorites: 'favoris',
  search: 'recherche',
  stop: 'fiche arrêt',
  nearby: 'arrêts proches',
  lines: 'lignes',
  traffic: 'infos trafic',
  vehicle: 'véhicules',
  profile: 'profil',
  luma: 'Luma',
  navigation: 'barre de navigation',
  footer: 'pied de page',
}

export const uiTargetLabels = {
  heading: 'titres',
  text: 'texte',
  secondaryText: 'texte secondaire',
  stop: 'arrêts',
  destination: 'destinations et lignes',
  schedule: 'horaires',
  button: 'boutons',
  link: 'liens',
  input: 'champs',
  icon: 'icônes',
  card: 'cartes',
}

const styleBounds = {
  fontSize: { min: 8, max: 96, unit: 'px', css: 'font-size' },
  fontWeight: { options: [400, 500, 600, 700], css: 'font-weight' },
  color: { hex: true, css: 'color' },
  backgroundColor: { hex: true, css: 'background-color' },
  borderWidth: { min: 0, max: 16, unit: 'px', css: 'border-width' },
  borderStyle: { options: ['solid', 'dashed', 'dotted', 'double', 'none'], css: 'border-style' },
  borderColor: { hex: true, css: 'border-color' },
  borderRadius: { min: 0, max: 72, unit: 'px', css: 'border-radius' },
  minHeight: { min: 36, max: 140, unit: 'px', css: 'min-height' },
  underline: { boolean: true },
}

export function isScopedStylePatch(style) {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return false
  const entries = Object.entries(style)
  if (!entries.length) return false
  return entries.every(([prop, value]) => {
    if (!Object.hasOwn(styleBounds, prop)) return false
    const rule = styleBounds[prop]
    if (rule.options) return rule.options.includes(value)
    if (rule.boolean) return typeof value === 'boolean'
    if (rule.hex) return isHexColor(value)
    return Number.isInteger(value) && value >= rule.min && value <= rule.max
  })
}

export function isScopedChanges(changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 10) return false
  const seen = new Set()
  return changes.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3) return false
    if (!Object.hasOwn(uiScopeLabels, item.scope) || !Object.hasOwn(uiTargetLabels, item.target)) return false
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
  if (keys.length === 1 && Object.hasOwn(uiScopeLabels, args.scope)) return true
  if (keys.length === 2 && Object.hasOwn(uiScopeLabels, args.scope) && Object.hasOwn(uiTargetLabels, args.target)) return true
  return false
}

export function isScopedStylesMap(scopes) {
  if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) return false
  return Object.entries(scopes).every(([scope, targets]) => {
    if (!Object.hasOwn(uiScopeLabels, scope) || !targets || typeof targets !== 'object' || Array.isArray(targets)) return false
    return Object.entries(targets).every(([target, style]) => Object.hasOwn(uiTargetLabels, target) && isScopedStylePatch(style))
  })
}

/** Corrige uniquement le contraste texte/fond lorsqu'un couple couleur + fond est défini ensemble. */
export function resolveScopedPatch(existing = {}, patch, fallbackBackground = '#FFFFFF') {
  const next = { ...existing }
  for (const [key, value] of Object.entries(patch)) {
    next[key] = typeof value === 'string' && isHexColor(value) ? value.toUpperCase() : value
  }
  const adjusted = []
  if (next.color) {
    const bg = next.backgroundColor || fallbackBackground
    if (contrastRatio(bg, next.color) < 4.5) {
      const safe = readableColor(next.color, bg, 4.5)
      if (safe !== next.color) {
        next.color = safe
        adjusted.push('color')
      }
    }
  }
  return { style: next, adjusted }
}

function targetSelectors(scope, target) {
  const root = `[data-ui-scope="${scope}"]`
  switch (target) {
    case 'heading':
      return [`${root} :where(h1, h2, h3, h4, h5, h6, [data-ui-target="heading"])`]
    case 'text':
      return [`${root} :where(p, span, label, li, [data-ui-target="text"]):not(.material-icons-round, [data-ui-role], [data-ui-target])`]
    case 'secondaryText':
      return [`${root} :where(.text-xs, [class*="text-gray-400"], [class*="text-gray-500"], [class*="text-gray-600"], [class*="dark:text-gray-300"], [class*="dark:text-gray-400"], [data-ui-target="secondaryText"]):not(.material-icons-round, [data-ui-role])`]
    case 'stop':
      return [`${root} :where([data-ui-role="stop"], [data-ui-role="stop"] > span:not(.material-icons-round))`]
    case 'destination':
      return [`${root} :where([data-ui-role="destination"])`]
    case 'schedule':
      return [`${root} :where([data-ui-role="schedule"], [data-ui-role="schedule"] :where(span):not(.live-dot))`]
    case 'button':
      return [`${root} :where(button:not([role="switch"], [data-ui-role="schedule"]), a.bg-primary)`]
    case 'link':
      return [`${root} :where(a:not(.bottom-nav-item, .bg-primary))`]
    case 'input':
      return [`${root} :where(input:not([type="color"], [type="checkbox"], [type="radio"]), select, textarea)`]
    case 'icon':
      return [`${root} :where(.material-icons-round)`]
    case 'card':
      return [`${root} :where([data-ui-target="card"])`]
    default:
      return []
  }
}

/** Génère la feuille CSS des surcharges hiérarchiques (vide si aucune surcharge). */
export function buildScopedStylesCss(scopes) {
  const blocks = []
  for (const [scope, targets] of Object.entries(scopes ?? {})) {
    for (const [target, style] of Object.entries(targets ?? {})) {
      const selectors = targetSelectors(scope, target)
      if (!selectors.length) continue
      const layoutDecls = []
      const colorDecls = []
      const hasBorderWidth = Object.hasOwn(style, 'borderWidth')
      const hasBorderStyle = Object.hasOwn(style, 'borderStyle')
      for (const [prop, value] of Object.entries(style)) {
        if (prop === 'underline') {
          layoutDecls.push(`text-decoration: ${value ? 'underline' : 'none'} !important;`)
        } else if (['color', 'backgroundColor', 'borderColor'].includes(prop)) {
          colorDecls.push(`${styleBounds[prop].css}: ${value} !important;`)
        } else {
          const rule = styleBounds[prop]
          layoutDecls.push(`${rule.css}: ${value}${rule.unit ?? ''} !important;`)
        }
      }
      if (hasBorderWidth && style.borderWidth > 0 && !hasBorderStyle) {
        layoutDecls.push('border-style: solid !important;')
      } else if (hasBorderStyle && style.borderStyle !== 'none' && !hasBorderWidth) {
        layoutDecls.push('border-width: 2px !important;')
      }
      if (layoutDecls.length) {
        const prefixed = selectors.map((sel) => `html[data-scoped-style] ${sel}`).join(', ')
        blocks.push(`${prefixed} { ${layoutDecls.join(' ')} }`)
      }
      if (colorDecls.length) {
        const prefixed = selectors.map((sel) => `html[data-scoped-style]:not(.high-contrast) ${sel}`).join(', ')
        blocks.push(`${prefixed} { ${colorDecls.join(' ')} }`)
      }
    }
  }
  return blocks.join('\n')
}
