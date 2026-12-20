import axios from 'axios'

/**
 * Client API centralisé pour communiquer avec le backend
 */

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

const instance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    Accept: 'application/json',
  },
})

// Cache simple avec TTL
const cache = new Map()
const inflight = new Map()
const DEFAULT_TTL = 60 * 1000 // 60 secondes

const buildKey = (url, params = {}) => `${url}|${JSON.stringify(params)}`

/**
 * Effectue une requête GET avec cache
 */
async function get(url, { expectArray = false, ttl = DEFAULT_TTL, ...config } = {}) {
  if (config.signal?.aborted) throw new axios.CanceledError()
  // Un signal appartient à son écran : son annulation ne doit pas se propager
  // aux autres consommateurs de la même URL. Seuls les appels sans signal partagent leur promesse.
  const canShare = !config.signal
  const key = buildKey(url, config.params || {})
  const cached = cache.get(key)
  const now = Date.now()

  // Retourne le cache si valide
  if (cached && now - cached.timestamp < ttl) {
    return cached.response
  }

  // Évite les requêtes en double
  if (canShare && inflight.has(key)) {
    return inflight.get(key)
  }

  const request = instance
    .get(url, config)
    .catch((error) => {
      if (axios.isCancel(error)) {
        throw error
      }

      // Les écrans doivent distinguer une panne d'une liste réellement vide.
      // Conserver le rejet permet à leurs états d'erreur et boutons Réessayer de fonctionner.
      throw new Error(error?.response
        ? 'Le serveur ne peut pas charger les données. Réessayez dans un instant.'
        : 'Connexion au serveur impossible. Vérifiez votre connexion et réessayez.')
    })
    .then((response) => {
      const contentType = response.headers['content-type']?.split(';')[0].trim().toLowerCase()
      const isJson = contentType === 'application/json' || contentType?.endsWith('+json')
      const invalidList = expectArray && response.data != null && !Array.isArray(response.data)
      if (!isJson || invalidList) {
        throw new Error('Réponse inattendue du serveur. Réessayez dans un instant.')
      }
      cache.set(key, { response, timestamp: Date.now() })
      return response
    })
    .finally(() => {
      if (canShare) inflight.delete(key)
    })

  if (canShare) inflight.set(key, request)
  return request
}

async function getList(url, config) {
  const response = await get(url, { ...config, expectArray: true })
  return response.data ?? []
}

// ============================================
// API Methods - Données référentielles (DR)
// ============================================

/**
 * Récupère la liste de tous les arrêts
 */
export async function getArrets(signal) {
  return getList('/search', { signal })
}

/**
 * Récupère la liste des lignes
 */
export async function getLignes(signal) {
  return getList('/getLingnes', { signal })
}

/**
 * Récupère les arrêts d'une variante de ligne
 */
export async function getArretsFromLigne(idLigne, idVariante, signal) {
  return getList(`/getArretFromLigne/${idLigne}/${idVariante}`, { signal })
}

/**
 * Récupère les variantes desservant un arrêt
 */
export async function getVariantesDesservantArret(idArret, signal) {
  return getList(`/getVariantesDesservantArret/${idArret}`, { signal })
}

/**
 * Récupère les détails d'un véhicule
 */
export async function getDetailsVehicule(numVehicule, signal) {
  const response = await get(`/detailsVehicule/${encodeURIComponent(numVehicule)}`, {
    signal,
    ttl: 24 * 60 * 60 * 1000
  })
  return response.data ?? null
}

// ============================================
// API Methods - Temps réel (TR)
// ============================================

/**
 * Récupère les informations temps réel d'un véhicule
 */
export async function getDetailsVehiculeTempsReel(numVehicule, signal) {
  const response = await get(`/detailsVehiculeTempsReel/${encodeURIComponent(numVehicule)}`, {
    signal,
    ttl: 15 * 1000
  })
  return response.data ?? null
}

/**
 * Récupère les temps d'attente pour un lieu/arrêt
 */
export async function getTempsLieu(nomArret, signal) {
  const response = await get(`/getTempsLieu/${encodeURIComponent(nomArret)}`, { 
    signal,
    ttl: 30 * 1000 // 30 secondes pour les données temps réel
  })
  return response.data ?? null
}

/**
 * Récupère les temps d'attente d'un arrêt exact via son identifiant
 */
export async function getTempsArret(idArret, signal) {
  const response = await get(`/getTempsArret/${encodeURIComponent(idArret)}`, {
    signal,
    ttl: 15 * 1000
  })
  return response.data ?? null
}

/**
 * Récupère les arrêts proches d'une position GPS
 */
export async function getArretsProches(
  latitude,
  longitude,
  signal,
  { forceRefresh = false } = {},
) {
  return getList('/getArretsProches', {
    signal,
    params: { latitude, longitude },
    ttl: forceRefresh ? 0 : 30 * 1000
  })
}

/**
 * Récupère l'état de toutes les lignes (perturbations)
 */
export async function getEtatLignes(signal) {
  return getList('/etatLignes', { signal })
}

/**
 * Récupère les messages d'info trafic pour une ligne
 */
export async function getMessages(idLigne, signal) {
  return getList(`/messages/${idLigne}`, { signal })
}

function parseLumaPayload(data) {
  const actions = data?.actions === undefined ? [] : data.actions
  const nextContext = data?.contextId ?? null
  if (typeof data?.reply === 'string' && data.reply.trim() && Array.isArray(actions) &&
    (nextContext === null || typeof nextContext === 'string' && nextContext.length === 36)) {
    return { reply: data.reply.trim(), actions, contextId: nextContext }
  }
  return null
}

function lumaStatusError(status) {
  if (status === 429) return new Error('Trop de demandes. Réessayez dans une minute.')
  if (status === 409) {
    return Object.assign(new Error('La mémoire de Luma a expiré. Commencez une nouvelle conversation.'), { status: 409 })
  }
  if (status === 504) return new Error('Luma a mis trop de temps à répondre.')
  return new Error('Luma est temporairement indisponible.')
}

function parseSseBlock(block) {
  let event = 'message'
  const dataLines = []
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue
    const separator = line.indexOf(':')
    const field = separator === -1 ? line : line.slice(0, separator)
    const rawValue = separator === -1 ? '' : line.slice(separator + 1)
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue
    if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
  }
  if (!dataLines.length) return null
  return { event, data: JSON.parse(dataLines.join('\n')) }
}

/** Reprend le contexte temporaire avec les résultats des dernières actions locales.
 * Utilise le streaming SSE lorsqu’il est pris en charge par le serveur, avec repli JSON.
 */
export async function askLuma(message, signal, contextId, actionResults, appearance, { onDelta } = {}) {
  const requestController = new AbortController()
  let timedOut = false
  let timeoutId = null

  const resetTimeout = () => {
    clearTimeout(timeoutId)
    // Laisser au backend le temps de signaler son propre délai de 15 secondes.
    timeoutId = setTimeout(() => {
      timedOut = true
      requestController.abort()
    }, 20_000)
  }

  const onCallerAbort = () => requestController.abort()
  if (signal?.aborted) {
    throw new DOMException('Requête annulée', 'AbortError')
  }
  signal?.addEventListener('abort', onCallerAbort, { once: true })
  resetTimeout()

  try {
    const response = await fetch(`${API_BASE_URL}/luma`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({ message, contextId, actionResults, appearance }),
      signal: requestController.signal,
    })

    if (!response.ok) throw lumaStatusError(response.status)

    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (contentType !== 'text/event-stream' || !response.body) {
      const payload = parseLumaPayload(await response.json())
      if (payload) return payload
      throw new Error('Luma est temporairement indisponible.')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let finalPayload = null

    const handleBlock = (rawBlock) => {
      const parsed = parseSseBlock(rawBlock)
      if (!parsed) return
      if (parsed.event === 'delta' && typeof parsed.data?.text === 'string' && parsed.data.text) {
        onDelta?.(parsed.data.text)
      } else if (parsed.event === 'done') {
        finalPayload = parseLumaPayload(parsed.data)
      } else if (parsed.event === 'error') {
        throw lumaStatusError(parsed.data?.status)
      }
    }

    try {
      while (true) {
        const { done, value } = await reader.read()
        resetTimeout()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const blocks = buffer.split(/\r?\n\r?\n/)
        buffer = blocks.pop() ?? ''
        for (const block of blocks) handleBlock(block)
      }
      buffer += decoder.decode()
      if (buffer.trim()) handleBlock(buffer)
    } finally {
      reader.releaseLock()
    }

    if (finalPayload) return finalPayload
    throw new Error('Luma est temporairement indisponible.')
  } catch (error) {
    if (signal?.aborted) throw error
    if (timedOut) throw new Error('Luma a mis trop de temps à répondre.')
    if (error?.status === 409 || error?.message?.startsWith('Trop de demandes') ||
      error?.message?.startsWith('Luma ')) {
      throw error
    }
    if (error instanceof TypeError) {
      throw new Error('Connexion impossible. Vérifiez votre connexion internet.')
    }
    throw new Error('Luma est temporairement indisponible.')
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onCallerAbort)
  }
}
