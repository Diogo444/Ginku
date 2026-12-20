<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getArretsProches, getTempsArret } from '@/services/api'
import { useGeolocation } from '@/composables/useGeolocation'
import ProfileButton from '@/components/ProfileButton.vue'
import LineBadge from '@/components/LineBadge.vue'
import Loader from '@/components/loader.vue'
import ErrorState from '@/components/ErrorState.vue'
defineOptions({ name: 'NearbyStopsPage' })

const MAX_VISIBLE_STOPS = 5
const MAX_GROUPS_PER_STOP = 4
const MAX_PASSAGES_PER_GROUP = 2
const REFRESH_INTERVAL_MS = 20 * 1000
const MOVEMENT_THRESHOLD_METERS = 75
const DEDUPE_STOP_DISTANCE_METERS = 60

const loading = ref(true)
const refreshingStops = ref(false)
const isManualRefreshing = ref(false)
const error = ref(null)
const nearbyStops = ref([])
const statusMessage = ref('Recherche de votre position…')
const liveAnnouncement = ref('Recherche de votre position…')
const isPageVisible = ref(typeof document === 'undefined' ? true : document.visibilityState === 'visible')
const lastUpdatedAt = ref(null)

const nearbyAbortController = ref(null)
const pendingNearbyPosition = ref(null)
let timesBatchId = 0
let refreshTimerId = null
let announcementTimerId = null
const activeTimesControllers = new Set()
const {
  position: userPosition,
  status: geolocationStatus,
  error: geolocationError,
  requestPosition,
  startWatching,
  stopWatching,
  resetError: resetGeolocationError,
} = useGeolocation()

const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
})

function announce(message) {
  if (announcementTimerId) {
    clearTimeout(announcementTimerId)
  }

  liveAnnouncement.value = ''
  announcementTimerId = window.setTimeout(() => {
    liveAnnouncement.value = message
  }, 40)
}

function toRadians(value) {
  return (value * Math.PI) / 180
}

function calculateDistanceMeters(fromLat, fromLon, toLat, toLon) {
  const earthRadius = 6371e3
  const deltaLat = toRadians(toLat - fromLat)
  const deltaLon = toRadians(toLon - fromLon)
  const lat1 = toRadians(fromLat)
  const lat2 = toRadians(toLat)

  const a =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) * Math.sin(deltaLon / 2)

  return Math.round(earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

function formatDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) return null
  if (distanceMeters < 1000) return `${distanceMeters} m`
  return `${(distanceMeters / 1000).toFixed(1).replace('.', ',')} km`
}

function formatLastUpdated(date) {
  return date ? timeFormatter.format(date) : null
}

function normalizeStopName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

function hasValidCoordinates(stop) {
  return (
    Number.isFinite(stop?.latitude) &&
    Number.isFinite(stop?.longitude) &&
    (stop.latitude !== 0 || stop.longitude !== 0)
  )
}

function areStopsClose(firstStop, secondStop) {
  if (!hasValidCoordinates(firstStop) || !hasValidCoordinates(secondStop)) {
    return false
  }

  return (
    calculateDistanceMeters(
      firstStop.latitude,
      firstStop.longitude,
      secondStop.latitude,
      secondStop.longitude,
    ) <= DEDUPE_STOP_DISTANCE_METERS
  )
}

function buildStopMergeKey(sourceStops) {
  return sourceStops
    .map((stop) => stop.id)
    .sort()
    .join('|')
}

function aggregateStopAccessibility(sourceStops) {
  if (sourceStops.length && sourceStops.every((stop) => stop.accessibilite === 1)) {
    return 1
  }

  if (sourceStops.length && sourceStops.every((stop) => stop.accessibilite === 2)) {
    return 2
  }

  return 0
}

function stopRefreshTimer() {
  if (refreshTimerId) {
    clearInterval(refreshTimerId)
    refreshTimerId = null
  }
}

function abortTimesRequests() {
  for (const controller of activeTimesControllers) {
    controller.abort()
  }
  activeTimesControllers.clear()
}

function cleanupPendingRequests() {
  nearbyAbortController.value?.abort()
  nearbyAbortController.value = null
  abortTimesRequests()
}

function createTimesController() {
  const controller = new AbortController()
  activeTimesControllers.add(controller)
  controller.signal.addEventListener(
    'abort',
    () => {
      activeTimesControllers.delete(controller)
    },
    { once: true },
  )
  return controller
}

function startRefreshTimer() {
  if (refreshTimerId || !isPageVisible.value) return

  refreshTimerId = window.setInterval(() => {
    refreshStopTimes({ silent: true })
  }, REFRESH_INTERVAL_MS)
}

function buildMapsUrl(stop) {
  if (!Number.isFinite(stop.latitude) || !Number.isFinite(stop.longitude)) return '#'
  return `https://www.google.com/maps/dir/?api=1&destination=${stop.latitude},${stop.longitude}`
}

function formatPassage(passage) {
  if (!passage) return { text: '--', isClose: false }

  if (passage.typeDeTemps === 0 && Number.isFinite(passage.tempsEnSeconde)) {
    if (passage.tempsEnSeconde <= 60) {
      return { text: 'À l’approche', isClose: true }
    }

    if (passage.tempsEnSeconde <= 120) {
      return { text: passage.temps || '2 min', isClose: true }
    }
  }

  return {
    text: passage.temps || '--',
    isClose: false,
  }
}

function groupStopTimes(payload) {
  const source = Array.isArray(payload?.listeTemps) ? payload.listeTemps : []
  const groups = new Map()

  for (const item of source) {
    const key = [
      item.idLigne,
      item.destination,
      item.precisionDestination || '',
      item.sensAller ? '1' : '0',
    ].join('|')

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        idLigne: item.idLigne,
        numLignePublic: item.numLignePublic,
        couleurFond: item.couleurFond,
        couleurTexte: item.couleurTexte,
        destination: item.destination,
        precisionDestination: item.precisionDestination,
        modeTransport: item.modeTransport,
        passages: [],
        hasTheoreticalPassage: false,
      })
    }

    const group = groups.get(key)
    group.hasTheoreticalPassage = group.hasTheoreticalPassage || item.fiable === false

    if (group.passages.length < MAX_PASSAGES_PER_GROUP) {
      group.passages.push({
        key: `${key}-${group.passages.length}`,
        ...formatPassage(item),
        isTheoretical: item.fiable === false,
      })
    }
  }

  return Array.from(groups.values()).slice(0, MAX_GROUPS_PER_STOP)
}

function combineStopTimes(sourceStops, sourceTimesById = {}) {
  const listeTemps = []

  for (const sourceStop of sourceStops) {
    const entry = sourceTimesById[sourceStop.id]

    if (Array.isArray(entry?.timesItems)) {
      listeTemps.push(...entry.timesItems)
    }
  }

  return groupStopTimes({ listeTemps })
}

function summarizeTimesError(sourceStops, sourceTimesById = {}) {
  const entries = sourceStops
    .map((sourceStop) => sourceTimesById[sourceStop.id])
    .filter(Boolean)

  if (!entries.length) return null

  const errorCount = entries.filter((entry) => entry.timesError).length
  if (!errorCount) return null

  const hasSuccessfulSource = entries.some((entry) => entry.timesError == null)

  return hasSuccessfulSource
    ? 'Certains horaires n’ont pas pu être actualisés.'
    : 'Impossible de charger les horaires en direct.'
}

async function runWithConcurrency(items, limit, worker) {
  const queue = [...items]
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const nextItem = queue.shift()
      if (!nextItem) return
      await worker(nextItem)
    }
  })

  await Promise.all(runners)
}

function syncStopDistances(position) {
  nearbyStops.value = nearbyStops.value.map((stop) => ({
    ...stop,
    distanceMeters: Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)
      ? calculateDistanceMeters(position.latitude, position.longitude, stop.latitude, stop.longitude)
      : null,
  }))
}

function hasMovedEnough(firstPosition, secondPosition) {
  if (!firstPosition || !secondPosition) return true

  return (
    calculateDistanceMeters(
      firstPosition.latitude,
      firstPosition.longitude,
      secondPosition.latitude,
      secondPosition.longitude,
    ) >= MOVEMENT_THRESHOLD_METERS
  )
}

async function refreshStopTimes({ silent = false } = {}) {
  if (!nearbyStops.value.length) return

  const currentBatchId = ++timesBatchId
  abortTimesRequests()
  const sourceStops = Array.from(
    new Map(
      nearbyStops.value
        .flatMap((stop) => stop.sourceStops || [])
        .map((sourceStop) => [sourceStop.id, sourceStop]),
    ).values(),
  )

  nearbyStops.value = nearbyStops.value.map((stop) => ({
    ...stop,
    timesLoading: !stop.groups?.length,
    timesRefreshing: Boolean(stop.groups?.length),
    timesError: null,
  }))

  const updates = new Map()

  await runWithConcurrency(sourceStops, 3, async (sourceStop) => {
    const controller = createTimesController()

    try {
      const data = await getTempsArret(sourceStop.id, controller.signal)
      updates.set(sourceStop.id, {
        timesItems: Array.isArray(data?.listeTemps) ? data.listeTemps : [],
        timesError: null,
      })
    } catch (requestError) {
      if (requestError?.code === 'ERR_CANCELED') return

      updates.set(sourceStop.id, {
        timesError: 'Impossible de charger les horaires en direct.',
      })
    } finally {
      activeTimesControllers.delete(controller)
    }
  })

  if (currentBatchId !== timesBatchId) return

  nearbyStops.value = nearbyStops.value.map((stop) => {
    const sourceTimesById = { ...(stop.sourceTimesById || {}) }

    for (const sourceStop of stop.sourceStops || []) {
      const next = updates.get(sourceStop.id)

      if (next?.timesError) {
        sourceTimesById[sourceStop.id] = {
          ...(sourceTimesById[sourceStop.id] || { timesItems: [] }),
          timesError: next.timesError,
        }
        continue
      }

      if (next) {
        sourceTimesById[sourceStop.id] = next
      } else if (!sourceTimesById[sourceStop.id]) {
        sourceTimesById[sourceStop.id] = {
          timesItems: [],
          timesError: null,
        }
      }
    }

    return {
      ...stop,
      groups: combineStopTimes(stop.sourceStops || [], sourceTimesById),
      sourceTimesById,
      timesError: summarizeTimesError(stop.sourceStops || [], sourceTimesById),
      timesLoading: false,
      timesRefreshing: false,
    }
  })

  lastUpdatedAt.value = new Date()

  if (!silent) {
    announce('Horaires des arrêts proches actualisés.')
  }
}

function buildStopsList(rawStops, position) {
  const previousStops = new Map(nearbyStops.value.map((stop) => [stop.mergeKey, stop]))
  const groupedStops = []

  for (const stop of rawStops) {
    const normalizedName = normalizeStopName(stop.nom)
    const distanceMeters =
      Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)
        ? calculateDistanceMeters(position.latitude, position.longitude, stop.latitude, stop.longitude)
        : null

    const existingGroup = groupedStops.find(
      (group) => group.normalizedName === normalizedName && areStopsClose(group.primaryStop, stop),
    )

    if (existingGroup) {
      existingGroup.sourceStops.push(stop)

      if (
        distanceMeters != null &&
        (existingGroup.distanceMeters == null || distanceMeters < existingGroup.distanceMeters)
      ) {
        existingGroup.primaryStop = stop
        existingGroup.distanceMeters = distanceMeters
      }

      continue
    }

    groupedStops.push({
      normalizedName,
      primaryStop: stop,
      distanceMeters,
      sourceStops: [stop],
    })
  }

  return groupedStops
    .sort(
      (first, second) =>
        (first.distanceMeters ?? Number.POSITIVE_INFINITY) -
        (second.distanceMeters ?? Number.POSITIVE_INFINITY),
    )
    .slice(0, MAX_VISIBLE_STOPS)
    .map((group) => {
      const mergeKey = buildStopMergeKey(group.sourceStops)
      const previous = previousStops.get(mergeKey)

      return {
        ...group.primaryStop,
        mergeKey,
        distanceMeters: group.distanceMeters,
        sourceStops: group.sourceStops,
        mergedCount: group.sourceStops.length,
        accessibilite: aggregateStopAccessibility(group.sourceStops),
        groups: previous?.groups || [],
        sourceTimesById: previous?.sourceTimesById || {},
        timesError: previous?.timesError || null,
        timesLoading: previous?.timesLoading || false,
        timesRefreshing: false,
      }
    })
}

async function fetchNearbyStops(position, { silent = false, forceRefresh = false } = {}) {
  if (!position) return
  if (nearbyAbortController.value && !hasMovedEnough(pendingNearbyPosition.value, position)) {
    return
  }

  nearbyAbortController.value?.abort()
  abortTimesRequests()

  const controller = new AbortController()
  nearbyAbortController.value = controller
  pendingNearbyPosition.value = position

  if (!nearbyStops.value.length) {
    loading.value = true
  } else {
    refreshingStops.value = true
  }

  error.value = null
  statusMessage.value = 'Recherche des arrêts proches…'

  try {
    const data = await getArretsProches(position.latitude, position.longitude, controller.signal, {
      forceRefresh,
    })
    const nextStops = buildStopsList(Array.isArray(data) ? data : [], position)

    nearbyStops.value = nextStops
    statusMessage.value = nextStops.length
      ? `${nextStops.length} arrêt${nextStops.length > 1 ? 's' : ''} proche${nextStops.length > 1 ? 's' : ''} trouvé${nextStops.length > 1 ? 's' : ''}`
      : 'Aucun arrêt trouvé dans un rayon proche'

    if (!silent) {
      announce(statusMessage.value)
    }

    await refreshStopTimes({ silent: true })
  } catch (requestError) {
    if (requestError?.code === 'ERR_CANCELED') return

    console.error('Erreur arrêts proches:', requestError)
    error.value = 'Impossible de récupérer les arrêts proches pour le moment.'
    statusMessage.value = error.value
    announce(error.value)
  } finally {
    if (nearbyAbortController.value === controller) {
      nearbyAbortController.value = null
      pendingNearbyPosition.value = null
    }

    loading.value = false
    refreshingStops.value = false
  }
}

function syncLiveProcesses() {
  if (isPageVisible.value && geolocationStatus.value === 'ready') {
    startWatching()
    startRefreshTimer()
    return
  }

  stopWatching()
  stopRefreshTimer()
}

async function handleManualRefresh() {
  if (isManualRefreshing.value) return

  isManualRefreshing.value = true
  const lastKnownPosition = userPosition.value

  if (!nearbyStops.value.length) {
    loading.value = true
  }

  error.value = null
  statusMessage.value = 'Actualisation de votre position…'
  resetGeolocationError()

  try {
    const refreshedPosition = await requestPosition()
    const positionToUse = refreshedPosition || lastKnownPosition

    // Même si la permission reste refusée, une dernière position connue permet
    // encore de retenter réellement l'appel des arrêts sans reprendre le cache.
    if (positionToUse) {
      await fetchNearbyStops(positionToUse, { forceRefresh: true })
    }
  } finally {
    isManualRefreshing.value = false
  }
}

function handleVisibilityChange() {
  isPageVisible.value = document.visibilityState === 'visible'
}

const lastUpdatedLabel = computed(() => formatLastUpdated(lastUpdatedAt.value))
const hasBlockingGeolocationIssue = computed(
  () =>
    ['denied', 'timeout', 'unavailable', 'unsupported'].includes(geolocationStatus.value) &&
    !nearbyStops.value.length,
)
const locationNotice = computed(() => {
  if (!nearbyStops.value.length) return null
  if (!['timeout', 'unavailable'].includes(geolocationStatus.value)) return null
  return geolocationError.value
})

function handlePositionUpdate(nextPosition, previousPosition) {
  if (!nextPosition) return

  error.value = null
  syncLiveProcesses()

  if (previousPosition) {
    syncStopDistances(nextPosition)
  }

  // Une actualisation manuelle enchaîne elle-même position et arrêts afin de
  // garantir que le second appel ignore le cache de l'API.
  if (isManualRefreshing.value) return

  const movedEnough =
    !previousPosition || hasMovedEnough(previousPosition, nextPosition)

  if (movedEnough || !nearbyStops.value.length) {
    fetchNearbyStops(nextPosition, { silent: Boolean(previousPosition) })
  }
}

function syncGeolocationStatus() {
  if (geolocationStatus.value === 'ready') {
    syncLiveProcesses()
    return
  }

  if (geolocationStatus.value === 'pending') {
    statusMessage.value = 'Recherche de votre position…'
    return
  }

  if (geolocationStatus.value === 'unsupported') {
    loading.value = false
    statusMessage.value = 'La géolocalisation n’est pas disponible sur cet appareil.'
    announce(statusMessage.value)
    return
  }

  if (['denied', 'timeout', 'unavailable'].includes(geolocationStatus.value)) {
    loading.value = false
    statusMessage.value = geolocationError.value || 'Position temporairement indisponible.'
    announce(statusMessage.value)
  }
}

watch(isPageVisible, (visible) => {
  syncLiveProcesses()

  if (visible && userPosition.value) {
    if (geolocationStatus.value !== 'denied') {
      resetGeolocationError()
      startWatching()
    }

    refreshStopTimes({ silent: true })
  } else if (visible && geolocationStatus.value !== 'denied') {
    requestPosition()
  }
})

watch(userPosition, handlePositionUpdate)
watch(geolocationStatus, syncGeolocationStatus)
watch(geolocationError, () => {
  if (geolocationError.value) {
    syncGeolocationStatus()
  }
})

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  syncGeolocationStatus()

  if (geolocationStatus.value !== 'unsupported') {
    requestPosition()
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  stopWatching()
  stopRefreshTimer()
  cleanupPendingRequests()

  if (announcementTimerId) {
    clearTimeout(announcementTimerId)
  }
})
</script>

<template>
  <div class="flex min-h-full w-full flex-col">
    <header class="sticky top-0 z-50 border-b border-gray-200 bg-background-light/95 px-4 pb-3 pt-4 backdrop-blur-md transition-colors duration-300 dark:border-gray-800 dark:bg-background-dark/95 sm:px-6 sm:pt-6">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <span class="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary dark:bg-primary/15 dark:text-primary">
            <span class="material-icons-round text-sm" aria-hidden="true">near_me</span>
            Autour de vous
          </span>
          <h1 class="mt-3 text-2xl font-semibold text-gray-900 dark:text-white sm:text-3xl">Arrêts proches</h1>
          <p class="mt-1 hidden max-w-2xl text-sm text-gray-500 dark:text-gray-400 sm:block sm:text-[15px]">
            Consultez les arrêts autour de vous, les prochains passages exacts et un itinéraire rapide vers l’arrêt choisi.
          </p>
        </div>

        <ProfileButton />
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-gray-600 dark:text-gray-300">
        <span class="font-medium text-gray-900 dark:text-gray-100">{{ statusMessage }}</span>
        <span
          v-if="refreshingStops"
          class="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300"
        >
          <span class="material-icons-round animate-spin text-sm" aria-hidden="true">sync</span>
          Actualisation
        </span>
        <span
          v-if="lastUpdatedLabel"
          class="text-[11px] font-medium text-gray-500 dark:text-gray-400"
        >
          Mise à jour {{ lastUpdatedLabel }}
        </span>
      </div>

      <p class="sr-only" aria-live="polite">{{ liveAnnouncement }}</p>
    </header>

    <div class="flex-grow space-y-4 px-4 pb-8 pt-4 sm:px-6 sm:pt-6">
      <Loader v-if="loading && !nearbyStops.length" />

      <section
        v-else-if="geolocationStatus === 'unsupported'"
        class="rounded-3xl border border-gray-200 bg-surface-light p-4 shadow-soft dark:border-gray-800 dark:bg-surface-dark dark:shadow-none"
      >
        <div class="flex items-start gap-3">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            <span class="material-icons-round text-xl" aria-hidden="true">location_off</span>
          </div>
          <div>
            <h2 class="text-base font-semibold text-gray-900 dark:text-white">Géolocalisation indisponible</h2>
            <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Votre appareil ou votre navigateur ne permet pas d’utiliser cette fonctionnalité.
            </p>
          </div>
        </div>
      </section>

      <section
        v-else-if="geolocationStatus === 'denied' && !nearbyStops.length"
        class="rounded-3xl border border-primary/15 bg-surface-light p-4 shadow-soft dark:border-primary/20 dark:bg-surface-dark dark:shadow-none"
      >
        <div class="flex items-start gap-3">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary dark:bg-primary/15 dark:text-primary">
            <span class="material-icons-round text-xl" aria-hidden="true">location_disabled</span>
          </div>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-semibold text-gray-900 dark:text-white">Localisation non autorisée</h2>
            <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Autorise la localisation dans les paramètres de ton appareil pour afficher les arrêts proches.
            </p>
          </div>
        </div>

        <div class="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            class="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
            :disabled="isManualRefreshing"
            @click="handleManualRefresh"
          >
            {{ isManualRefreshing ? 'Demande en cours…' : 'Autoriser la localisation' }}
          </button>
        </div>
      </section>

      <section
        v-else-if="['timeout', 'unavailable'].includes(geolocationStatus) && !nearbyStops.length"
        class="rounded-3xl border border-amber-200 bg-amber-50/80 p-4 shadow-soft dark:border-amber-900/50 dark:bg-amber-950/20 dark:shadow-none"
      >
        <div class="flex items-start gap-3">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
            <span class="material-icons-round text-xl" aria-hidden="true">my_location</span>
          </div>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-semibold text-gray-900 dark:text-white">Position à relancer</h2>
            <p class="mt-1 text-sm text-gray-600 dark:text-gray-300">
              {{ geolocationError }}
            </p>
          </div>
        </div>

        <div class="mt-4">
          <button
            type="button"
            class="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
            :disabled="isManualRefreshing"
            @click="handleManualRefresh"
          >
            {{ isManualRefreshing ? 'Actualisation…' : 'Réessayer' }}
          </button>
        </div>
      </section>

      <ErrorState
        v-else-if="error && !nearbyStops.length"
        :message="error"
        @retry="handleManualRefresh"
      />

      <section
        v-else-if="!loading && !nearbyStops.length && !hasBlockingGeolocationIssue"
        class="rounded-3xl border border-dashed border-gray-200 bg-surface-light p-4 dark:border-gray-700 dark:bg-surface-dark"
      >
        <div class="flex items-start gap-3">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            <span class="material-icons-round text-xl" aria-hidden="true">explore_off</span>
          </div>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-semibold text-gray-900 dark:text-white">Aucun arrêt trouvé</h2>
            <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Aucun arrêt n’a été trouvé juste autour de vous pour le moment.
            </p>
          </div>
        </div>

        <div class="mt-4">
          <button
            type="button"
            class="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
            :disabled="isManualRefreshing"
            @click="handleManualRefresh"
          >
            {{ isManualRefreshing ? 'Actualisation…' : 'Réessayer' }}
          </button>
        </div>
      </section>

      <section v-else class="space-y-3">
        <div
          v-if="locationNotice"
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
          role="status"
        >
          <span class="inline-flex min-w-0 items-center gap-2">
            <span class="material-icons-round text-lg" aria-hidden="true">my_location</span>
            <span>{{ locationNotice }}</span>
          </span>
          <button
            type="button"
            class="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
            :disabled="isManualRefreshing"
            @click="handleManualRefresh"
          >
            {{ isManualRefreshing ? 'Actualisation…' : 'Réessayer' }}
          </button>
        </div>

        <article
          v-for="stop in nearbyStops"
          :key="stop.mergeKey"
          data-ui-scope="nearby"
          data-ui-target="card"
          class="overflow-hidden rounded-2xl border border-gray-100 bg-surface-light shadow-soft transition-colors dark:border-gray-800 dark:bg-surface-dark dark:shadow-none"
        >
          <div class="border-b border-gray-100 px-4 py-3 dark:border-gray-800 sm:px-5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 data-ui-role="stop" class="text-base font-semibold text-gray-900 dark:text-white sm:text-lg">
                    {{ stop.nom }}
                  </h2>
                  <span
                    v-if="stop.distanceMeters != null"
                    class="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                  >
                    <span class="material-icons-round text-sm" aria-hidden="true">near_me</span>
                    {{ formatDistance(stop.distanceMeters) }}
                  </span>
                  <span
                    v-if="stop.mergedCount > 1"
                    class="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-semibold text-primary dark:bg-primary/15 dark:text-primary"
                  >
                    <span class="material-icons-round text-sm" aria-hidden="true">compare_arrows</span>
                    {{ stop.mergedCount }} quais
                  </span>
                  <span
                    v-if="stop.accessibilite === 1"
                    class="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-[11px] font-semibold text-green-700 dark:bg-green-950/40 dark:text-green-300"
                  >
                    <span class="material-icons-round text-sm" aria-hidden="true">accessible</span>
                    Accessible
                  </span>
                </div>

                <p
                  v-if="stop.mergedCount > 1"
                  class="mt-1 text-xs text-gray-500 dark:text-gray-400"
                >
                  Quais très proches regroupés pour éviter les doublons dans la liste.
                </p>
              </div>

              <div class="flex shrink-0 items-center gap-2">
                <router-link
                  :to="{ name: 'ArretNomView', params: { nom: stop.nom } }"
                  class="inline-flex items-center justify-center rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 transition-colors hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-100 dark:hover:border-primary dark:hover:text-primary"
                >
                  Détails
                </router-link>

                <a
                  :href="buildMapsUrl(stop)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex h-9 w-9 items-center justify-center rounded-full border border-primary/20 bg-primary-soft text-primary transition-colors hover:bg-primary hover:text-white dark:border-primary/30 dark:bg-primary/10 dark:text-primary"
                  :aria-label="`Ouvrir l’itinéraire vers ${stop.nom}`"
                >
                  <span class="material-icons-round text-lg" aria-hidden="true">directions</span>
                </a>
              </div>
            </div>
          </div>

          <div class="px-4 pb-4 pt-3 sm:px-5">
            <div
              v-if="stop.timesLoading && !stop.groups.length"
              class="rounded-xl border border-dashed border-gray-200 px-4 py-4 dark:border-gray-700"
            >
              <Loader size="sm" />
            </div>

            <div
              v-else-if="stop.timesError && !stop.groups.length"
              class="rounded-xl border border-red-100 bg-red-50/70 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300"
              role="status"
            >
              {{ stop.timesError }}
            </div>

            <div v-else-if="stop.groups.length" class="space-y-2.5">
              <div
                v-if="stop.timesRefreshing"
                class="inline-flex items-center gap-2 rounded-full bg-gray-100 px-3 py-1 text-[11px] font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                role="status"
              >
                <span class="material-icons-round text-sm animate-spin" aria-hidden="true">sync</span>
                Mise à jour des passages…
              </div>

              <div
                v-for="group in stop.groups"
                :key="group.key"
                class="rounded-xl border border-gray-100 bg-gray-50/80 p-3 dark:border-gray-800 dark:bg-gray-900/30"
              >
                <div class="flex items-start gap-2.5">
                  <LineBadge
                    :num="group.numLignePublic || '?'"
                    :couleur-fond="group.couleurFond"
                    :couleur-texte="group.couleurTexte"
                    size="sm"
                  />

                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <p data-ui-role="destination" class="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900 dark:text-white">
                        {{ group.destination }}
                      </p>
                      <span
                        v-if="group.modeTransport === 1"
                        class="rounded-full bg-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:bg-gray-800 dark:text-gray-300"
                      >
                        Tram
                      </span>
                      <span
                        v-else
                        class="rounded-full bg-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:bg-gray-800 dark:text-gray-300"
                      >
                        Bus
                      </span>
                    </div>

                    <p
                      v-if="group.precisionDestination"
                      class="mt-0.5 text-xs text-gray-500 dark:text-gray-400"
                    >
                      {{ group.precisionDestination }}
                    </p>

                    <div class="mt-2 flex flex-wrap gap-1.5">
                      <span
                        v-for="passage in group.passages"
                        :key="passage.key"
                        data-ui-role="schedule"
                        :class="[
                          'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[13px] font-semibold',
                          passage.isClose
                            ? 'border-green-200 bg-green-100 text-green-800 dark:border-green-800 dark:bg-green-900/30 dark:text-green-300'
                            : 'border-gray-200 bg-white text-gray-800 dark:border-gray-700 dark:bg-surface-dark dark:text-gray-100'
                        ]"
                      >
                        <span v-if="passage.isClose" class="live-dot" aria-hidden="true"></span>
                        {{ passage.text }}
                        <span
                          v-if="passage.isTheoretical"
                          class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                        >
                          Théorique
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <p
                v-if="stop.timesError && stop.groups.length"
                class="text-xs text-gray-500 dark:text-gray-400"
              >
                {{ stop.timesError }}
              </p>
            </div>

            <div
              v-else
              class="rounded-xl border border-dashed border-gray-200 px-4 py-3 text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400"
            >
              Aucun passage proche n’est disponible pour cet arrêt pour le moment.
            </div>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>
