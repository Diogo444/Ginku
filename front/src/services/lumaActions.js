import { currentColors, resetCustomColors, setCustomColors, setTheme, setInterfaceStyle, resetInterfaceStyle, setScopedStyles, resetScopedStyles } from '@/stores/theme'
import { isHighContrast, setHighContrast } from '@/stores/accessibility'
import { colorLabels, isColorPatch } from '@/utils/colorPalette'
import { isStylePatch, styleFields } from '@/utils/interfaceStyle'
import { isScopedChanges, isScopedReset, uiScopeLabels, uiTargetLabels } from '@/utils/scopedStyle'

const isValidAction = (action) => {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return false
  if (['reset_theme_colors', 'reset_interface_style'].includes(action.name)) return Object.keys(action).length === 1
  if (action.name === 'reset_scoped_style') {
    const rest = { ...action }
    delete rest.name
    return isScopedReset(rest)
  }
  if (Object.keys(action).length !== 2) return false
  if (action.name === 'set_theme') return ['light', 'dark'].includes(action.theme)
  if (action.name === 'set_high_contrast') return typeof action.enabled === 'boolean'
  if (action.name === 'set_theme_colors') return isColorPatch(action.colors)
  if (action.name === 'set_interface_style') return isStylePatch(action.style)
  if (action.name === 'set_scoped_style') return isScopedChanges(action.changes)
  return false
}

/** Le contrat HTTP est vérifié avant toute écriture dans les préférences locales. */
function validateLumaActions(actions) {
  if (!Array.isArray(actions) || actions.length > 6 || !actions.every(isValidAction)) return false
  const names = new Set(actions.map(({ name }) => name))
  return names.size === actions.length && !(names.has('set_theme_colors') && names.has('reset_theme_colors')) &&
    !(names.has('set_interface_style') && names.has('reset_interface_style')) &&
    !(names.has('set_scoped_style') && names.has('reset_scoped_style'))
}

export async function executeLumaActions(actions) {
  if (!validateLumaActions(actions)) throw new Error('Luma a proposé un réglage non valide.')
  const results = new Map()
  // Le choix du thème et du contraste précède une éventuelle personnalisation.
  // Les résultats sont ensuite remis dans l'ordre des appels Gemini.
  const ordered = ['set_theme', 'set_high_contrast', 'set_theme_colors', 'reset_theme_colors', 'set_interface_style', 'reset_interface_style', 'set_scoped_style', 'reset_scoped_style']
  for (const name of ordered) {
    const action = actions.find((candidate) => candidate.name === name)
    if (!action) continue
    if (action.name === 'set_theme') {
      const saved = await setTheme(action.theme)
      const theme = action.theme === 'dark' ? 'sombre' : 'clair'
      results.set(name, {
        name: action.name,
        status: saved ? 'saved' : 'unsaved',
        message: saved
          ? `Le thème ${theme} est activé.`
          : `Le thème ${theme} est appliqué, mais sa sauvegarde a échoué.`,
      })
    } else if (action.name === 'set_high_contrast') {
      const saved = await setHighContrast(action.enabled)
      results.set(name, {
        name: action.name,
        status: saved ? 'saved' : 'failed',
        message: saved
          ? `Le contraste élevé est ${action.enabled ? 'activé' : 'désactivé'}.`
          : 'Impossible de modifier le contraste élevé. Réessayez depuis les réglages.',
      })
    } else if (['set_theme_colors', 'reset_theme_colors'].includes(action.name)) {
      const reset = action.name === 'reset_theme_colors'
      const { saved, colors, adjustments, changedColors } = reset
        ? { saved: await resetCustomColors(), colors: currentColors.value, adjustments: [], changedColors: currentColors.value }
        : await setCustomColors(action.colors)
      const visible = !isHighContrast.value
      const messages = [reset ? 'Les couleurs d’origine sont rétablies.' : 'La palette personnalisée est appliquée.']
      if (!visible) messages[0] = reset
        ? 'Les couleurs d’origine sont rétablies pour le thème normal.'
        : 'La palette est personnalisée. Elle sera visible après désactivation du contraste élevé.'
      if (adjustments.length) {
        const important = adjustments.filter((role) => Object.hasOwn(action.colors ?? {}, role) ||
          ['text', 'background', 'surface', 'button', 'input', 'navigation'].includes(role))
        const shown = [...new Set([...important, ...adjustments])].slice(0, 4)
        const remainder = adjustments.length - shown.length
        messages.push('Couleurs ajustées pour la lisibilité : ' + shown.map((role) => `${colorLabels[role]} ${colors[role]}`).join(', ') +
          (remainder ? ` et ${remainder} autres couleurs (voir les réglages).` : '.'))
      }
      if (!saved) messages.push('La sauvegarde a échoué.')
      results.set(name, {
        name, status: saved ? 'saved' : 'unsaved',
        colors: changedColors, visible, message: messages.join('\n'),
      })
    } else if (['set_scoped_style', 'reset_scoped_style'].includes(name)) {
      const reset = name === 'reset_scoped_style'
      const { saved, scopes } = reset
        ? await resetScopedStyles(action.scope, action.target)
        : await setScopedStyles(action.changes)
      const message = reset
        ? (action.scope
          ? `Les réglages de la zone ${uiScopeLabels[action.scope]}${action.target ? ` (${uiTargetLabels[action.target]})` : ''} sont rétablis.`
          : 'Toutes les surcharges locales sont rétablies.')
        : 'Réglages ciblés appliqués : ' + action.changes.map(({ scope, target }) => `${uiTargetLabels[target]} (${uiScopeLabels[scope]})`).join(', ') + '.'
      results.set(name, { name, status: saved ? 'saved' : 'unsaved', scopes, message: message + (saved ? '' : '\nLa sauvegarde a échoué.') })
    } else {
      const reset = name === 'reset_interface_style'
      const saved = reset ? await resetInterfaceStyle() : await setInterfaceStyle(action.style)
      const formatStyleValue = (role, value) => {
        if (typeof value === 'boolean') return value ? 'activé' : 'désactivé'
        if (['fontFamily', 'textWeight', 'buttonWeight', 'linkWeight', 'lineHeight'].includes(role)) return String(value)
        return `${value} px`
      }
      const message = reset ? 'La présentation d’origine est rétablie.' :
        'Présentation personnalisée : ' + Object.entries(action.style).map(([role, value]) =>
          `${styleFields[role].label.replace(/\s*\(px\)$/, '')} ${formatStyleValue(role, value)}`).join(', ') + '.'
      results.set(name, { name, status: saved ? 'saved' : 'unsaved', style: reset ? {} : action.style,
        message: message + (saved ? '' : '\nLa sauvegarde a échoué.') })
    }
  }
  return actions.map(({ name }) => results.get(name))
}
