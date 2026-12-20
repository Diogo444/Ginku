<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { isStopNotificationsSupported } from '@/composables/useStopNotifications'
import PwaStatus from '@/components/PwaStatus.vue'
import { getArrets, getLignes, getTempsLieu } from '@/services/api'
import { favorites, moveFavorite, removeFavorite } from '@/stores/favorites'
import ProfileButton from '@/components/ProfileButton.vue'
import { getProfileName } from '@/services/profile'
import LineBadge from '@/components/LineBadge.vue'
import Loader from '@/components/loader.vue'
import EmptyState from '@/components/EmptyState.vue'
import NotificationToggle from '@/components/NotificationToggle.vue'
import NotificationTiming from '@/components/NotificationTiming.vue'
defineOptions({ name: 'HomePage' })

const notificationsSupported = isStopNotificationsSupported()
const profileName = ref('')

onMounted(() => {
  try {
    profileName.value = getProfileName()
  } catch {
    // La personnalisation est facultative : une erreur de stockage ne bloque pas les horaires.
    console.warn('Impossible de lire le nom du profil sur cet appareil.')
  }
})

// ========== SEARCH ==========
const arrets = ref([])
const lignes = ref([])
const searchTerm = ref('')
const showDropdown = ref(false)
const searchWrapperRef = ref(null)
const searchInputRef = ref(null)
const searchLoading = ref(true)
const searchUnavailable = ref(false)
const abortController = ref(null)

function handleClickOutside(e) {
  if (searchWrapperRef.value && !searchWrapperRef.value.contains(e.target)) {
    showDropdown.value = false
  }
}

// Charger les arrêts au montage
onMounted(async () => {
  document.addEventListener('click', handleClickOutside)

  const controller = new AbortController()
  abortController.value = controller
  try {
    const [arretsResult, lignesResult] = await Promise.allSettled([
      getArrets(controller.signal),
      getLignes(controller.signal)
    ])

    // Quitter la page annule normalement ses appels : ne plus modifier cet écran.
    if (controller.signal.aborted) return
    searchUnavailable.value = arretsResult.status === 'rejected' || lignesResult.status === 'rejected'

    if (arretsResult.status === 'fulfilled') {
      arrets.value = arretsResult.value.filter((obj) => obj && typeof obj.nom === 'string' && obj.id)
    } else {
      console.error('Erreur lors du chargement des arrêts:', arretsResult.reason)
      arrets.value = []
    }

    if (lignesResult.status === 'fulfilled') {
      lignes.value = lignesResult.value.filter((ligne) => ligne && ligne.id && ligne.numLignePublic)
    } else {
      console.error('Erreur lors du chargement des lignes:', lignesResult.reason)
      lignes.value = []
    }
  } catch (error) {
    if (controller.signal.aborted) return
    searchUnavailable.value = true
    console.error('Erreur lors de la requête:', error)
    arrets.value = []
    lignes.value = []
  } finally {
    if (!controller.signal.aborted) searchLoading.value = false
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside)
  abortController.value?.abort()
  favoritesRefreshTimer.value && clearInterval(favoritesRefreshTimer.value)
})

// Normalisation pour la recherche
function normalize(str) {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

const searchResults = computed(() => {
  const term = normalize(searchTerm.value.trim())
  if (!term) return []

  const results = []

  const lineMatches = lignes.value
    .filter((ligne) => {
      const num = normalize(ligne.numLignePublic || '')
      const label = normalize(ligne.libellePublic || '')
      return num.includes(term) || label.includes(term)
    })
    .slice(0, 4)
    .map((ligne) => ({
      type: 'line',
      key: `line-${ligne.id}`,
      title: `Ligne ${ligne.numLignePublic}`,
      subtitle: (ligne.libellePublic || '').replace('<>', ' - '),
      badge: 'Ligne',
      icon: (ligne.numLignePublic || '').toUpperCase().startsWith('T') || ligne.modeTransport === 1 ? 'tram' : 'directions_bus',
      to: {
        name: 'ArretFromLigneView',
        params: {
          idLigne: ligne.id,
          idVariante: ligne.variantes?.[0]?.id,
          numLigne: ligne.numLignePublic,
        },
      },
      ligne
    }))

  results.push(...lineMatches)

  const seen = new Set()

  arrets.value.forEach((arret) => {
    if (!arret || typeof arret.nom !== 'string') return
    const nomOriginal = arret.nom
    const nom = normalize(nomOriginal)
    if (!nom.includes(term) || seen.has(nom)) return
    seen.add(nom)
    results.push({
      type: 'stop',
      key: `stop-${nom}`,
      title: nomOriginal,
      subtitle: 'Voir les prochains passages',
      badge: 'Arrêt',
      icon: 'place',
      to: { name: 'ArretNomView', params: { nom: nomOriginal } }
    })
  })

  const trimmed = searchTerm.value.trim()
  if (/^\d{2,3}$/.test(trimmed)) {
    results.unshift({
      type: 'vehicle',
      key: `vehicle-${trimmed}`,
      title: `Véhicule ${trimmed}`,
      subtitle: 'Voir les informations du véhicule',
      badge: 'Véhicule',
      icon: 'directions_bus',
      to: { name: 'VehiculePage', params: { num: trimmed } }
    })
  }

  return results.slice(0, 10)
})

watch(searchTerm, () => {
  showDropdown.value = searchTerm.value.trim().length > 0 && searchResults.value.length > 0
})

// ========== FAVORIS ==========
const favoritesData = ref(new Map()) // { favoriteId: { loading, error, temps } }
const favoritesRefreshTimer = ref(null)

// Normalisation pour comparaison
const normalizeText = (str) => {
  if (!str) return ''
  return str
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

// Charger les temps pour les favoris
const loadFavoritesData = async () => {
  // Copier la liste actuelle des favoris pour éviter les problèmes de réactivité
  const currentFavorites = [...favorites.value]

  for (const fav of currentFavorites) {
    if (!fav.nomArret) continue

    // Vérifier que le favori existe toujours
    if (!favorites.value.some(f => f.id === fav.id)) continue

    // Ne pas écraser si déjà en cours de chargement
    const existing = favoritesData.value.get(fav.id)
    if (existing?.loading) continue

    // Marquer comme loading
    favoritesData.value.set(fav.id, {
      ...existing,
      loading: true
    })

    try {
      const data = await getTempsLieu(fav.nomArret)

      // Re-vérifier que le favori existe toujours après l'appel API
      if (!favorites.value.some(f => f.id === fav.id)) {
        favoritesData.value.delete(fav.id)
        continue
      }

      if (data?.listeTemps) {
        // Trouver tous les temps pour cette ligne/destination (comparaison plus souple)
        const tempsListe = data.listeTemps.filter(t => {
          if (t.idLigne !== fav.idLigne) return false
          // Comparaison souple des destinations
          const destNorm = normalizeText(t.destination)
          const favDestNorm = normalizeText(fav.destination)
          return destNorm === favDestNorm ||
                 destNorm.includes(favDestNorm) ||
                 favDestNorm.includes(destNorm)
        }).slice(0, 3) // Prendre les 3 prochains

        favoritesData.value.set(fav.id, {
          loading: false,
          error: null,
          horaires: tempsListe.map(temps => ({
            minutes: temps.tempsEnSeconde != null ? Math.round(temps.tempsEnSeconde / 60) : null,
            fiable: temps.fiable,
            numVehicule: temps.numVehicule,
            tempsTexte: temps.temps
          }))
        })
      } else {
        favoritesData.value.set(fav.id, {
          loading: false,
          error: null,
          horaires: []
        })
      }
    } catch (e) {
      if (e?.code !== 'ERR_CANCELED') {
        favoritesData.value.set(fav.id, {
          loading: false,
          error: 'Erreur',
          horaires: []
        })
      }
    }
  }

  // Nettoyer les entrées pour les favoris supprimés
  const currentIds = new Set(favorites.value.map(f => f.id))
  for (const [id] of favoritesData.value) {
    if (!currentIds.has(id)) {
      favoritesData.value.delete(id)
    }
  }
}

// Rafraîchir les favoris périodiquement
onMounted(() => {
  loadFavoritesData()
  favoritesRefreshTimer.value = setInterval(loadFavoritesData, 30000) // 30s
})

// Changer l’ordre ne modifie pas les horaires associés aux identifiants.
watch(() => JSON.stringify(favorites.value.map(f => f.id).sort()), loadFavoritesData)

const reordering = ref(false)
const moveAnnouncement = ref('')
const directions = [
  { offset: -1, label: 'Monter', arrow: '↑' },
  { offset: 1, label: 'Descendre', arrow: '↓' }
]
const favoriteLabel = fav => `${fav.nomArret}, ligne ${fav.numLigne || fav.idLigne}, direction ${fav.destination}`

const reorder = async (fav, offset, button) => {
  const target = moveFavorite(fav.id, offset)
  if (target === undefined) return

  moveAnnouncement.value = `${favoriteLabel(fav)}, position ${target + 1} sur ${favorites.value.length}.`
  // Le déplacement du nœud dans la liste peut lui faire perdre le focus.
  await nextTick()
  button.focus({ preventScroll: true })
  button.scrollIntoView({ block: 'nearest' })
}

// Formater le temps d'attente pour les horaires multiples
const formatTempsHoraire = (horaire) => {
  if (!horaire) return null

  const tempsRestant = horaire.minutes

  if (tempsRestant === undefined || tempsRestant === null) {
    // Fallback sur le texte de l'API
    if (horaire.tempsTexte) {
      return { text: horaire.tempsTexte, isClose: false }
    }
    return null
  }

  if (tempsRestant <= 0) return { text: 'À l\'approche', isClose: true }
  if (tempsRestant < 60) return { text: `${tempsRestant} min`, isClose: tempsRestant <= 2 }
  return { text: `${Math.floor(tempsRestant / 60)}h${tempsRestant % 60}`, isClose: false }
}
</script>

<template>
  <div class="flex flex-col min-h-full w-full">
    <!-- Header sticky -->
    <header class="sticky top-0 z-50 bg-background-light/95 dark:bg-background-dark/95 backdrop-blur-md px-4 sm:px-6 pt-4 sm:pt-6 pb-2 border-b border-transparent transition-colors duration-300">
      <!-- Accueil et accès au profil -->
      <div class="flex justify-between items-center gap-3 mb-4 sm:mb-5">
        <div class="min-w-0 flex-1">
          <h1 class="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-white [overflow-wrap:anywhere]">{{ profileName ? `Bonjour ${profileName}` : 'Bonjour' }}</h1>
          <p class="text-xs sm:text-sm text-gray-500 dark:text-gray-400">Où souhaitez-vous aller ?</p>
        </div>
        <ProfileButton />
      </div>

      <!-- Barre de recherche -->
      <div ref="searchWrapperRef" data-ui-scope="search" class="relative mb-2" role="search" @keydown.escape="searchInputRef?.focus(); showDropdown = false">
        <div class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none z-30" aria-hidden="true">
          <span class="material-icons-round text-primary">search</span>
        </div>
        <input
          ref="searchInputRef"
          v-model="searchTerm"
          @focus="showDropdown = searchResults.length > 0"
          type="search"
          :placeholder="searchLoading ? 'Chargement...' : 'Rechercher une ligne, un arrêt, un véhicule...'"
          :disabled="searchLoading"
          :class="[
            'relative z-20 w-full py-3 sm:py-3.5 pl-11 sm:pl-12 pr-4 bg-white dark:bg-surface-dark border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder-gray-600 dark:placeholder-gray-400 shadow-sm transition-all text-sm sm:text-base font-normal focus:outline-none',
            showDropdown && searchResults.length > 0
              ? 'rounded-t-2xl rounded-b-none border-b-0 focus:border-gray-200 dark:focus:border-gray-700'
              : 'rounded-2xl focus:ring-2 focus:ring-primary/20 focus:border-primary'
          ]"
          autocomplete="off"
          aria-label="Rechercher une ligne, un arrêt ou un véhicule"
          aria-controls="search-results"
          aria-describedby="search-results-status"
        />

        <p id="search-results-status" role="status" class="sr-only">{{ showDropdown ? `${searchResults.length} résultat(s). Utilisez la touche Tabulation pour parcourir les liens.` : '' }}</p>

        <!-- Dropdown résultats -->
        <div
          v-show="showDropdown && searchResults.length > 0"
          id="search-results"
          class="absolute top-full left-0 w-full bg-white dark:bg-surface-dark border border-gray-200 dark:border-gray-700 border-t-0 rounded-b-2xl shadow-xl z-10 overflow-hidden"
        >
          <ul>
            <li
              v-for="result in searchResults"
              :key="result.key"
              class="border-b border-gray-50 dark:border-gray-800 last:border-0"
            >
              <router-link
                :to="result.to"
                class="px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 focus:bg-gray-50 dark:focus:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary/30 cursor-pointer flex items-center gap-3 w-full transition-colors"
                @click="showDropdown = false; searchTerm = ''"
                :aria-label="result.type === 'vehicle' ? 'Voir les informations du ' + result.title.toLowerCase() : 'Aller à ' + result.title"
              >
                <LineBadge
                  v-if="result.type === 'line'"
                  :num="result.ligne.numLignePublic"
                  :couleur-fond="result.ligne.couleurFond"
                  :couleur-texte="result.ligne.couleurTexte"
                  size="sm"
                  class="shrink-0"
                />
                <div
                  v-else
                  :class="[
                    'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                    result.type === 'vehicle'
                      ? 'bg-primary/10 text-primary'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
                  ]"
                  aria-hidden="true"
                >
                  <span class="material-icons-round text-lg">{{ result.icon }}</span>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span :data-ui-role="result.type === 'stop' ? 'stop' : result.type === 'line' ? 'destination' : undefined" class="text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{{ result.title }}</span>
                    <span class="shrink-0 rounded-full bg-gray-100 dark:bg-gray-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      {{ result.badge }}
                    </span>
                  </div>
                  <span class="block text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">{{ result.subtitle }}</span>
                </div>
                <span class="material-icons-round text-gray-400 dark:text-gray-600 text-lg shrink-0" aria-hidden="true">chevron_right</span>
              </router-link>
            </li>
          </ul>
        </div>
      </div>
      <p role="status" class="text-xs text-gray-700 dark:text-gray-300">
        {{ searchUnavailable ? 'La recherche d’arrêts ou de lignes est temporairement indisponible. Vous pouvez toujours rechercher un véhicule par son numéro.' : '' }}
      </p>
    </header>

    <!-- Contenu principal -->
    <div class="flex-grow px-4 sm:px-6 pb-8 space-y-6 sm:space-y-8 pt-3 sm:pt-4">
      <!-- Section Favoris -->
      <PwaStatus />
      <section data-ui-scope="favorites">
        <div class="flex flex-wrap gap-2 justify-between items-center mb-3 sm:mb-4">
          <h2 data-ui-target="heading" class="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">Mes Favoris</h2>
          <button
            v-if="favorites.length > 1"
            type="button"
            :aria-expanded="reordering"
            aria-controls="favorites-list"
            class="min-h-11 px-3 rounded-lg border font-semibold text-sm text-gray-900 dark:text-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            @click="reordering = !reordering; moveAnnouncement = ''"
          >
            {{ reordering ? 'Terminer' : 'Réorganiser' }}
            <span class="sr-only">{{ reordering ? ' la réorganisation des favoris' : ' les favoris' }}</span>
          </button>
        </div>

        <p role="status" aria-atomic="true" class="sr-only">{{ moveAnnouncement }}</p>
        <div v-if="favorites.length > 0" id="favorites-list" class="space-y-3 sm:space-y-4">
          <div
            v-for="(fav, index) in favorites"
            :key="fav.id"
            data-ui-target="card"
            class="bg-surface-light dark:bg-surface-dark rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-soft border border-gray-100 dark:border-gray-800 flex flex-wrap items-center justify-between group relative overflow-hidden"
          >
            <!-- Barre de couleur gauche -->
            <div
              class="absolute top-0 left-0 w-1 h-full"
              :style="{ backgroundColor: '#' + (fav.couleurFond || '666666') }"
            ></div>

            <router-link
              :to="{ name: 'ArretNomView', params: { nom: fav.nomArret } }"
              class="flex items-center gap-3 sm:gap-4 pl-2 min-w-0 flex-1 min-h-11 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <div class="relative flex-shrink-0">
                <LineBadge
                  :num="fav.numLigne"
                  :couleur-fond="fav.couleurFond"
                  :couleur-texte="fav.couleurTexte"
                  size="md"
                />
              </div>
              <div class="flex flex-col min-w-0">
                <span data-ui-role="destination" class="font-semibold text-gray-900 dark:text-gray-100 text-sm sm:text-[15px] truncate">{{ fav.destination }}</span>
                <span data-ui-role="stop" class="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 mt-0.5 truncate">
                  {{ fav.nomArret }}
                </span>
              </div>
            </router-link>

            <!-- Temps d'attente -->
            <div class="flex flex-col items-end gap-1.5 pr-1">
              <div class="flex items-center gap-2">
                <NotificationToggle v-if="notificationsSupported" :favorite="fav" size="sm" />

                <button
                  type="button"
                  @click.stop.prevent="removeFavorite(fav.id)"
                  class="min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-yellow-700 dark:text-yellow-400 hover:text-yellow-600 motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  title="Retirer des favoris"
                  :aria-label="'Retirer ' + fav.destination + ' des favoris'"
                  aria-pressed="true"
                >
                  <span class="material-icons-round text-xl" aria-hidden="true">star</span>
                </button>
              </div>

              <template v-if="favoritesData.get(fav.id)?.loading">
                <Loader size="sm" :centered="false" />
              </template>
              <template v-else-if="favoritesData.get(fav.id)?.horaires?.length > 0">
                <div class="flex flex-wrap justify-end gap-1.5">
                  <span
                    v-for="(horaire, idx) in favoritesData.get(fav.id).horaires"
                    :key="idx"
                    data-ui-role="schedule"
                    :class="[
                      'px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg font-semibold text-xs sm:text-sm',
                      formatTempsHoraire(horaire)?.isClose
                        ? 'bg-green-100 dark:bg-green-900/30 text-line-green border border-green-200 dark:border-green-800'
                        : 'bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-700'
                    ]"
                  >
                    <span class="flex items-center gap-1">
                      <span v-if="formatTempsHoraire(horaire)?.isClose" class="live-dot"></span>
                      {{ formatTempsHoraire(horaire)?.text || horaire.tempsTexte }}
                    </span>
                  </span>
                </div>
              </template>
              <template v-else>
                <span class="text-sm text-gray-400">--</span>
              </template>
            </div>
            <div
              v-if="reordering && favorites.length > 1"
              role="group"
              :aria-label="favoriteLabel(fav)"
              class="mt-2 w-full flex flex-wrap items-center gap-2 border-t border-gray-200 dark:border-gray-700 pt-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <span class="tabular-nums mx-auto">{{ index + 1 }} / {{ favorites.length }}</span>
              <button
                v-for="{ offset, label, arrow } in directions"
                :key="offset"
                type="button"
                :aria-label="label + ' ' + favoriteLabel(fav) + ', position ' + (index + 1) + ' sur ' + favorites.length"
                :aria-disabled="index + offset < 0 || index + offset >= favorites.length"
                class="min-h-11 flex-1 px-2 rounded-lg bg-gray-100 dark:bg-gray-800 font-medium whitespace-nowrap aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                @click="reorder(fav, offset, $event.currentTarget)"
              >
                <span aria-hidden="true">{{ arrow }}</span> {{ label }}
              </button>
            </div>
            <NotificationTiming :favorite="fav" :notifications-supported="notificationsSupported" />
          </div>
        </div>

        <!-- État vide -->
        <EmptyState
          v-else
          icon="star_border"
          title="Pas de favoris"
          message="Ajoutez des arrêts à vos favoris pour les retrouver ici"
        >
          <router-link
            to="/lignes"
            class="mt-4 px-4 py-2 bg-primary text-white rounded-full text-sm font-semibold hover:bg-primary/90 transition-colors"
          >
            Parcourir les lignes
          </router-link>
        </EmptyState>
      </section>

    </div>
  </div>
</template>
