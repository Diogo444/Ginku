import { computed, ref } from 'vue'
import { Preferences } from '@capacitor/preferences'

const validNotificationMinutes = (value, fallback) => Number.isInteger(value) && value >= 1 && value <= 60 ? value : fallback

const STORAGE_KEY = 'ginku-favorites'
let initializationPromise = null
let persistenceQueue = Promise.resolve()

export const waitForFavoritesPersistence = () => persistenceQueue

/**
 * Structure d'un favori :
 * {
 *   id: string,           // Identifiant unique (ex: "arret_Gare Viotte_T1_Hauts du Chazal")
 *   type: 'arret' | 'ligne',
 *   nomArret: string,     // Nom de l'arrêt
 *   idLigne: string,      // ID de la ligne
 *   numLigne: string,     // Numéro public de la ligne (ex: "T1", "L3")
 *   destination: string,  // Destination de la ligne
 *   couleurFond: string,  // Couleur de fond de la ligne
 *   couleurTexte: string, // Couleur du texte de la ligne
 *   notifyEnabled: boolean, // Notifications d'arrivée Android ou Web Push (défaut false)
 *   notifyBeforeMinutes: number, // Première alerte (1–60 min, défaut 2)
 *   notifyIntervalMinutes: number, // Intervalle entre les seuils (1–60 min, défaut 1)
 *   createdAt: number     // Timestamp de création
 * }
 */

const deserializeFavorites = (serializedFavorites) => {
  const parsedFavorites = JSON.parse(serializedFavorites)

  if (!Array.isArray(parsedFavorites)) {
    throw new TypeError('Le format des favoris sauvegardés est invalide')
  }

  return parsedFavorites
    .filter((favorite) => (
      favorite &&
      typeof favorite.id === 'string' &&
      typeof favorite.nomArret === 'string' &&
      typeof favorite.idLigne === 'string' &&
      typeof favorite.destination === 'string'
    ))
    .map((favorite) => ({
      ...favorite,
      // Les favoris sauvegardés avant l'ajout de cette fonctionnalité n'ont pas ce champ.
      notifyEnabled: favorite.notifyEnabled === true,
      notifyBeforeMinutes: validNotificationMinutes(favorite.notifyBeforeMinutes, 2),
      notifyIntervalMinutes: validNotificationMinutes(favorite.notifyIntervalMinutes, 1)
    }))
}

// État réactif des favoris
export const favorites = ref([])

// Computed pour vérification rapide
const favoritesIds = computed(() => new Set(favorites.value.map(f => f.id)))

const persistFavorites = () => {
  const serializedFavorites = JSON.stringify(favorites.value)

  // Les écritures sont mises en file afin qu'une action rapide ne puisse pas
  // terminer avant une sauvegarde plus ancienne et restaurer un état obsolète.
  persistenceQueue = persistenceQueue
    .catch(() => undefined)
    .then(() => Preferences.set({
      key: STORAGE_KEY,
      value: serializedFavorites
    }))
    .catch((error) => {
      console.warn('Erreur lors de la sauvegarde des favoris:', error)
    })
}

const loadLegacyFavorites = () => {
  if (typeof localStorage === 'undefined') return null

  const serializedFavorites = localStorage.getItem(STORAGE_KEY)
  if (serializedFavorites === null) return null

  return deserializeFavorites(serializedFavorites)
}

/**
 * Charge les favoris natifs avant le montage de l'application et migre, si
 * nécessaire, ceux sauvegardés par les anciennes versions dans localStorage.
 */
export const initializeFavorites = () => {
  if (initializationPromise) return initializationPromise

  initializationPromise = (async () => {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEY })

      if (value !== null) {
        favorites.value = deserializeFavorites(value)
        const migrated = JSON.stringify(favorites.value)
        // Persister les nouveaux champs dès la mise à jour, sans recréer les favoris.
        if (migrated !== value) {
          await Preferences.set({ key: STORAGE_KEY, value: migrated })
        }
        return
      }

      const legacyFavorites = loadLegacyFavorites()
      if (legacyFavorites === null) return

      favorites.value = legacyFavorites
      await Preferences.set({
        key: STORAGE_KEY,
        value: JSON.stringify(legacyFavorites)
      })

      // L'ancienne copie n'est supprimée qu'une fois l'écriture native réussie.
      localStorage.removeItem(STORAGE_KEY)
    } catch (error) {
      console.warn('Erreur lors du chargement des favoris:', error)

      try {
        const legacyFavorites = loadLegacyFavorites()
        if (legacyFavorites !== null) favorites.value = legacyFavorites
      } catch (legacyError) {
        console.warn('Erreur lors du chargement des anciens favoris:', legacyError)
      }
    }
  })()

  return initializationPromise
}

/**
 * Génère un ID unique pour un favori
 */
export const generateFavoriteId = (nomArret, idLigne, destination) => {
  return `arret_${nomArret}_${idLigne}_${destination}`
}

/**
 * Vérifie si un élément est en favori
 */
export const isFavorite = (id) => {
  return favoritesIds.value.has(id)
}

/**
 * Ajoute un favori
 */
const addFavorite = (favorite) => {
  if (!isFavorite(favorite.id)) {
    favorites.value.push({
      notifyEnabled: false,
      notifyBeforeMinutes: 2,
      notifyIntervalMinutes: 1,
      ...favorite,
      createdAt: Date.now()
    })
    persistFavorites()
  }
}

export const moveFavorite = (id, offset) => {
  const index = favorites.value.findIndex(f => f.id === id)
  const target = index + offset
  if (index < 0 || ![-1, 1].includes(offset) || target < 0 || target >= favorites.value.length) return

  const reordered = [...favorites.value]
  const [favorite] = reordered.splice(index, 1)
  reordered.splice(target, 0, favorite)
  favorites.value = reordered
  persistFavorites()
  return target
}

/**
 * Supprime un favori
 */
export const removeFavorite = (id) => {
  const index = favorites.value.findIndex(f => f.id === id)
  if (index !== -1) {
    favorites.value.splice(index, 1)
    persistFavorites()
  }
}

/**
 * Toggle un favori (ajoute si absent, supprime si présent)
 */
export const toggleFavorite = (favorite) => {
  if (isFavorite(favorite.id)) {
    removeFavorite(favorite.id)
    return false
  } else {
    addFavorite(favorite)
    return true
  }
}

/**
 * Active ou désactive les notifications d'arrivée d'un favori
 */
export const setNotifyEnabled = (id, enabled) => {
  const favorite = favorites.value.find(f => f.id === id)
  if (!favorite || favorite.notifyEnabled === enabled) return

  favorite.notifyEnabled = enabled
  persistFavorites()
}

/** Délais entiers en minutes, de 1 à 60, propres à chaque favori. */
export const setNotificationTiming = (id, before, interval) => {
  if (![before, interval].every(value => Number.isInteger(value) && value >= 1 && value <= 60)) {
    throw new TypeError('Choisis des minutes entières entre 1 et 60.')
  }
  const favorite = favorites.value.find(f => f.id === id)
  if (!favorite) return
  favorite.notifyBeforeMinutes = before
  favorite.notifyIntervalMinutes = interval
  persistFavorites()
}
