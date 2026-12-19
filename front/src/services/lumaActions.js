import { setTheme } from '@/stores/theme'
import { setHighContrast } from '@/stores/accessibility'

const isValidAction = (action) => {
  if (!action || typeof action !== 'object' || Array.isArray(action) || Object.keys(action).length !== 2) return false
  if (action.name === 'set_theme') return ['light', 'dark'].includes(action.theme)
  if (action.name === 'set_high_contrast') return typeof action.enabled === 'boolean'
  return false
}

/** Le contrat HTTP est vérifié avant toute écriture dans les préférences locales. */
function validateLumaActions(actions) {
  return Array.isArray(actions) && actions.length <= 2 && actions.every(isValidAction) &&
    new Set(actions.map(({ name }) => name)).size === actions.length
}

export async function executeLumaActions(actions) {
  if (!validateLumaActions(actions)) throw new Error('Luma a proposé un réglage non valide.')
  return Promise.all(actions.map(async (action) => {
    if (action.name === 'set_theme') {
      const saved = await setTheme(action.theme)
      const theme = action.theme === 'dark' ? 'sombre' : 'clair'
      return {
        name: action.name,
        status: saved ? 'saved' : 'unsaved',
        message: saved
          ? `Le thème ${theme} est activé.`
          : `Le thème ${theme} est appliqué, mais sa sauvegarde a échoué.`,
      }
    }
    const saved = await setHighContrast(action.enabled)
    return {
      name: action.name,
      status: saved ? 'saved' : 'failed',
      message: saved
        ? `Le contraste élevé est ${action.enabled ? 'activé' : 'désactivé'}.`
        : 'Impossible de modifier le contraste élevé. Réessayez depuis les réglages.',
    }
  }))
}
