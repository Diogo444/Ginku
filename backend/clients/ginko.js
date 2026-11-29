import axios from 'axios'
import http from 'node:http'
import https from 'node:https'

const NETWORK_CODES = new Set([
  'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'ERR_NETWORK', 'ERR_BAD_REQUEST', 'ERR_BAD_RESPONSE', 'ERR_CANCELED', 'ERR_FR_TOO_MANY_REDIRECTS',
])

export class GinkoError extends Error {
  constructor(code, status) {
    super('Requête Ginko en échec')
    this.name = 'GinkoError'
    this.code = code
    this.status = status
  }
}

export function createGinkoClient({ apiKey, logger = console, adapter }) {
  const transport = axios.create({
    baseURL: 'https://api.ginko.voyage',
    timeout: 8000,
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true }),
    ...(adapter && { adapter }),
  })

  /** Retourne `objets` tel que reçu. Le consommateur décide des valeurs de repli. */
  async function getObjects(path, params, { allowMissingEnvelope = false } = {}) {
    if (typeof path !== 'string' || !/^\/(?:DR|TR)\/[A-Za-z0-9]+\.do$/.test(path)) {
      throw new TypeError('Chemin Ginko invalide')
    }

    let data
    try {
      ({ data } = await transport.get(path, { params: { ...params, apiKey } }))
    } catch (error) {
      const code = NETWORK_CODES.has(error?.code) ? error.code : 'UPSTREAM_ERROR'
      const responseStatus = error?.response?.status
      const status = Number.isInteger(responseStatus) && responseStatus >= 100 && responseStatus <= 599
        ? responseStatus
        : null
      // L’erreur Axios contient l’URL, les paramètres et parfois le corps amont.
      logger.error(`[ginko] ${path}`, { code, status })
      throw new GinkoError(code, status)
    }

    if (data == null && !allowMissingEnvelope) throw new Error('Enveloppe Ginko absente')
    return data?.objets
  }

  return {
    getObjects,
    getArrivals(params, options) {
      return getObjects('/TR/getTempsLieu.do', { ...params, nb: 3 }, options)
    },
  }
}
