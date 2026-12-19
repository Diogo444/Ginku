import { resolve } from 'node:path'
import { configDotenv } from 'dotenv'
import { parseCacheConfig } from './cache.config.js'

const DEFAULT_ORIGINS = 'https://ginku.diogo-andrade.org,http://localhost:5173'
const DEFAULT_STORE_PATH = 'data/web-push-subscriptions.json'

function parsePort(value) {
  const port = value?.trim() || '3000'
  // Le port 0 laisse le système choisir un port libre pour les tests d’intégration.
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error('PORT doit être un entier entre 0 et 65535')
  }
  return Number(port)
}

function parseOrigins(value) {
  const origins = new Set((value || DEFAULT_ORIGINS).split(',').map((origin) => origin.trim()).filter(Boolean))
  for (const origin of origins) {
    const url = URL.parse(origin)
    // Comparaison exacte avec l’en-tête Origin envoyé par les navigateurs.
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('WEB_PUSH_ORIGINS doit contenir des origines HTTP(S) sans chemin')
    }
  }
  return origins
}

/** APIKEY est obligatoire. Web Push est facultatif et actif seulement avec les trois valeurs VAPID. */
export function parseEnvironment(env) {
  const port = parsePort(env.PORT)
  const apiKey = env.APIKEY?.trim()
  if (!apiKey) throw new Error('APIKEY est obligatoire pour accéder à Ginko')
  // GEMINI_API_KEY est facultative pour pouvoir utiliser Ginku sans Luma.
  const geminiApiKey = env.GEMINI_API_KEY?.trim() || null
  const cache = parseCacheConfig(env)

  const publicKey = env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = env.VAPID_PRIVATE_KEY?.trim()
  const subject = env.VAPID_SUBJECT?.trim()
  const vapid = publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null

  // Une configuration partielle désactive Web Push comme auparavant.
  if (!vapid) return { port, apiKey, geminiApiKey, cache, webPush: null }

  const path = env.WEB_PUSH_STORE_PATH || DEFAULT_STORE_PATH
  if (path.includes('\0')) throw new Error('WEB_PUSH_STORE_PATH contient un caractère invalide')
  return {
    port,
    apiKey,
    geminiApiKey,
    cache,
    webPush: { vapid, origins: parseOrigins(env.WEB_PUSH_ORIGINS), storePath: resolve(path) },
  }
}

/** Charge le .env du répertoire courant. Les variables du processus restent prioritaires. */
export function loadConfig() {
  const fileEnv = {}
  const { error } = configDotenv({ processEnv: fileEnv })
  if (error && error.code !== 'ENOENT') throw new Error('Impossible de lire le fichier .env')
  return parseEnvironment({ ...fileEnv, ...process.env })
}
