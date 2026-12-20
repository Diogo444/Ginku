import { computed, ref } from 'vue'
import { Preferences } from '@capacitor/preferences'
import { defaultPalette, isColorPatch, paletteVariables, resolvePalette, restorePalette } from '@/utils/colorPalette'
import { defaultStyle, isStylePatch, styleVariables } from '@/utils/interfaceStyle'
import { buildScopedStylesCss, isScopedChanges, isScopedStylesMap, resolveScopedPatch } from '@/utils/scopedStyle'

const STORAGE_KEY = 'ginku-theme'
export const CUSTOM_COLORS_KEY = 'ginku-custom-colors'
export const INTERFACE_STYLE_KEY = 'ginku-interface-style'
export const SCOPED_STYLES_KEY = 'ginku-scoped-styles'
let initializationPromise = null
let persistenceQueue = Promise.resolve()
let hasSavedTheme = false

// L'import attend les écritures antérieures avant de remplacer les préférences.
export const waitForThemePersistence = () => persistenceQueue

// Vérifie la préférence système
const getSystemPreference = () => {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

const isValidTheme = (theme) => theme === 'dark' || theme === 'light'

// État réactif du thème
export const isDark = ref(getSystemPreference() === 'dark')
export const customColors = ref(null)
export const currentColors = computed(() => customColors.value ?? defaultPalette(isDark.value))
export const customStyle = ref({})
export const currentStyle = computed(() => ({ ...defaultStyle(), ...customStyle.value }))
export const scopedStyles = ref({})

// Applique le thème au DOM
const applyTheme = (dark) => {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', dark)
  }
}

function applyCustomColors(colors) {
  customColors.value = colors
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('custom-theme', colors !== null)
  // Seules des valeurs hexadécimales vérifiées deviennent des variables CSS.
  for (const [name, value] of Object.entries(paletteVariables(colors ?? defaultPalette(isDark.value)))) {
    if (colors) root.style.setProperty(name, value)
    else root.style.removeProperty(name)
  }
}

function applyInterfaceStyle(style) {
  const previous = styleVariables(customStyle.value)
  customStyle.value = style
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const name of Object.keys(previous)) root.style.removeProperty(name)
  for (const [name, value] of Object.entries(styleVariables(style))) root.style.setProperty(name, value)
  if (Object.keys(style).length) root.dataset.interfaceStyle = Object.keys(style).join(' ')
  else delete root.dataset.interfaceStyle
  root.toggleAttribute('data-underline-links', style.underlineLinks === true)
}

function applyScopedStyles(scopes) {
  scopedStyles.value = scopes
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const css = buildScopedStylesCss(scopes)
  root.toggleAttribute('data-scoped-style', Boolean(css))
  let styleEl = document.getElementById('ginku-scoped-styles')
  if (!css) {
    styleEl?.remove()
    return
  }
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = 'ginku-scoped-styles'
    document.head.appendChild(styleEl)
  }
  styleEl.textContent = css
}

const persistTheme = (write) => {
  persistenceQueue = persistenceQueue
    .catch(() => undefined)
    .then(write)
    .then(() => true)
    .catch((error) => {
      console.warn('Erreur lors de la sauvegarde du thème:', error)
      return false
    })
  return persistenceQueue
}

async function loadCustomColors() {
  try {
    const { value } = await Preferences.get({ key: CUSTOM_COLORS_KEY })
    if (!value) return
    const colors = restorePalette(JSON.parse(value), isDark.value)
    if (colors) applyCustomColors(colors)
  } catch (error) {
    console.warn('Erreur lors du chargement des couleurs personnalisées:', error)
  }
}

async function loadInterfaceStyle() {
  try {
    const { value } = await Preferences.get({ key: INTERFACE_STYLE_KEY })
    if (value) {
      const style = JSON.parse(value)
      if (isStylePatch(style)) applyInterfaceStyle(style)
    }
  } catch (error) {
    console.warn('Erreur lors du chargement des réglages d’interface:', error)
  }
}

async function loadScopedStyles() {
  try {
    const { value } = await Preferences.get({ key: SCOPED_STYLES_KEY })
    if (value) {
      const scopes = JSON.parse(value)
      if (isScopedStylesMap(scopes)) applyScopedStyles(scopes)
    }
  } catch (error) {
    console.warn('Erreur lors du chargement des surcharges locales:', error)
  }
}
const loadLegacyTheme = () => {
  if (typeof localStorage === 'undefined') return null

  try {
    const legacyTheme = localStorage.getItem(STORAGE_KEY)
    return isValidTheme(legacyTheme) ? legacyTheme : null
  } catch (error) {
    console.warn('Erreur lors du chargement de l’ancien thème:', error)
    return null
  }
}

/**
 * Charge le thème natif avant le montage de l'application et migre le choix
 * enregistré par les anciennes versions dans localStorage lorsqu'il existe.
 */
export const initializeTheme = () => {
  if (initializationPromise) return initializationPromise

  initializationPromise = (async () => {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEY })

      if (isValidTheme(value)) {
        hasSavedTheme = true
        isDark.value = value === 'dark'
        applyTheme(isDark.value)
        return
      }

      const legacyTheme = loadLegacyTheme()
      if (legacyTheme !== null) {
        hasSavedTheme = true
        isDark.value = legacyTheme === 'dark'
        applyTheme(isDark.value)

        await Preferences.set({ key: STORAGE_KEY, value: legacyTheme })
        localStorage.removeItem(STORAGE_KEY)
        return
      }

      isDark.value = getSystemPreference() === 'dark'
      applyTheme(isDark.value)
    } catch (error) {
      console.warn('Erreur lors du chargement du thème:', error)

      const legacyTheme = loadLegacyTheme()
      hasSavedTheme = legacyTheme !== null
      isDark.value = (legacyTheme || getSystemPreference()) === 'dark'
      applyTheme(isDark.value)
    } finally {
      await Promise.all([loadCustomColors(), loadInterfaceStyle(), loadScopedStyles()])
    }
  })()

  return initializationPromise
}

// Set un thème spécifique
export const setTheme = (theme) => {
  const selectedTheme = theme === 'dark' ? 'dark' : 'light'

  hasSavedTheme = true
  isDark.value = selectedTheme === 'dark'
  applyTheme(isDark.value)
  applyCustomColors(null)
  return persistTheme(async () => {
    await Preferences.set({ key: STORAGE_KEY, value: selectedTheme })
    await Preferences.remove({ key: CUSTOM_COLORS_KEY })
  })
}

/** Les corrections sont calculées et appliquées en un seul changement de palette. */
export async function setCustomColors(patch) {
  if (!isColorPatch(patch)) throw new Error('Choisissez des couleurs hexadécimales valides.')
  const { colors, adjustments, changedColors } = resolvePalette(currentColors.value, patch)
  applyCustomColors(colors)
  const saved = await persistTheme(() => Preferences.set({ key: CUSTOM_COLORS_KEY, value: JSON.stringify(colors) }))
  return { saved, colors, adjustments, changedColors }
}

export async function resetCustomColors() {
  applyCustomColors(null)
  return persistTheme(() => Preferences.remove({ key: CUSTOM_COLORS_KEY }))
}

export async function setInterfaceStyle(patch) {
  if (!isStylePatch(patch)) throw new Error('Choisissez des réglages d’interface valides.')
  const style = { ...customStyle.value, ...patch }
  applyInterfaceStyle(style)
  return persistTheme(() => Preferences.set({ key: INTERFACE_STYLE_KEY, value: JSON.stringify(style) }))
}

export async function resetInterfaceStyle() {
  applyInterfaceStyle({})
  return persistTheme(() => Preferences.remove({ key: INTERFACE_STYLE_KEY }))
}

export async function setScopedStyles(changes) {
  if (!isScopedChanges(changes)) throw new Error('Choisissez des réglages ciblés valides.')
  const next = JSON.parse(JSON.stringify(scopedStyles.value))
  const adjustments = []
  const fallbackBg = currentColors.value.surface
  for (const { scope, target, style } of changes) {
    next[scope] ??= {}
    const { style: resolved, adjusted } = resolveScopedPatch(next[scope][target], style, fallbackBg)
    next[scope][target] = resolved
    if (adjusted.length) adjustments.push({ scope, target, color: resolved.color })
  }
  applyScopedStyles(next)
  const saved = await persistTheme(() => Preferences.set({ key: SCOPED_STYLES_KEY, value: JSON.stringify(next) }))
  return { saved, scopes: next, adjustments }
}

export async function resetScopedStyles(scope, target) {
  let next = {}
  if (scope) {
    next = JSON.parse(JSON.stringify(scopedStyles.value))
    if (target && next[scope]) {
      delete next[scope][target]
      if (!Object.keys(next[scope]).length) delete next[scope]
    } else {
      delete next[scope]
    }
  }
  applyScopedStyles(next)
  const saved = Object.keys(next).length
    ? await persistTheme(() => Preferences.set({ key: SCOPED_STYLES_KEY, value: JSON.stringify(next) }))
    : await persistTheme(() => Preferences.remove({ key: SCOPED_STYLES_KEY }))
  return { saved, scopes: next }
}

// Applique immédiatement la préférence système pendant le chargement natif.
applyTheme(isDark.value)

// Écouter les changements de préférence système
if (typeof window !== 'undefined' && window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    // Ne change automatiquement que si l'utilisateur n'a pas fait de choix explicite
    if (!hasSavedTheme) {
      isDark.value = e.matches
      applyTheme(isDark.value)
    }
  })
}
