import express from 'express'
import cors from 'cors'
import { createGeminiClient } from './clients/gemini.js'
import { createLumaRouter } from './modules/luma/luma.routes.js'
import { createLumaService } from './modules/luma/luma.service.js'
import { createGinkoClient } from './clients/ginko.js'
import { createCache } from './core/cache.js'
import { createErrorHandler } from './core/error.middleware.js'
import { createArretsRouter } from './modules/arrets/arrets.routes.js'
import { createArretsService } from './modules/arrets/arrets.service.js'
import { createLignesRouter } from './modules/lignes/lignes.routes.js'
import { createLignesService } from './modules/lignes/lignes.service.js'
import { createVehiculesRouter } from './modules/vehicules/vehicules.routes.js'
import { createVehiculesService } from './modules/vehicules/vehicules.service.js'
import { createHorairesRouter } from './modules/horaires/horaires.routes.js'
import { createHorairesService } from './modules/horaires/horaires.service.js'
import { initializeWebPush } from './modules/notifications/index.js'

/** Construit l’application avec sa configuration validée et un watcher à démarrer séparément. */
export async function createApp({ apiKey, geminiApiKey, webPush, cache }, {
  logger = console,
  ginko = createGinkoClient({ apiKey, logger }),
  gemini = createGeminiClient({ apiKey: geminiApiKey, logger }),
} = {}) {
  const app = express()
  const fetchWithCache = createCache(cache)
  const services = { ginko, fetchWithCache, ...cache }
  const horaires = createHorairesService(services)
  const { router, watcher } = await initializeWebPush(webPush, horaires.getPassagesByName, logger)

  app.use(cors())
  app.use('/api/luma', createLumaRouter(createLumaService(gemini)))
  app.use('/api/notifications', router)
  app.use('/api',
    createArretsRouter(createArretsService(services)),
    createLignesRouter(createLignesService(services)),
    createVehiculesRouter(createVehiculesService(services)),
    createHorairesRouter(horaires),
  )
  app.get('/health', (_req, res) => res.send('ok'))
  app.use(createErrorHandler({ logger }))
  return { app, watcher }
}
