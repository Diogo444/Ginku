import { PUSH_POLL_INTERVAL_MS, PUSH_SEND_OPTIONS } from '../../config/notifications.config.js'
import { evaluateArrival } from './arrivals.js'

export function createPushWatcher({ store, fetchPassages, sendPush, logger = console }) {
  let timer
  let activePoll
  let stopped = false

  async function runPoll() {
    try {
      await store.prune()
      // Mutualiser les requêtes pour tous les navigateurs surveillant un même arrêt.
      const byStop = new Map()
      for (const record of store.records.values()) {
        for (const stop of record.stops) {
          const entries = byStop.get(stop.nomArret) || []
          entries.push({ record, stop })
          byStop.set(stop.nomArret, entries)
        }
      }
      for (const [name, entries] of byStop) {
        if (stopped) break
        let passages
        try {
          passages = await fetchPassages(name)
          if (!Array.isArray(passages)) throw new Error('Horaires invalides')
        } catch {
          logger.warn('[web-push] Horaires indisponibles ; nouvel essai au prochain cycle')
          continue
        }
        for (const { record, stop } of entries) {
          // Un favori désactivé pendant une requête ne doit plus produire d'alerte.
          if (stopped || store.records.get(record.id) !== record) continue
          const update = evaluateArrival(stop, passages, record.states[stop.id])
          if (!update?.payload) continue
          try {
            // Les messages périmés ne doivent pas attendre longtemps hors réseau.
            await sendPush(record.subscription, JSON.stringify(update.payload), PUSH_SEND_OPTIONS)
            if (store.records.get(record.id) === record) {
              record.states[stop.id] = update.state
              await store.persist()
            }
          } catch (error) {
            if ([404, 410].includes(error.statusCode)) {
              if (store.records.get(record.id) === record) {
                store.records.delete(record.id)
                await store.persist()
              }
            } else {
              // Ne jamais journaliser l'endpoint, les clés ou la réponse du fournisseur.
              logger.warn('[web-push] Envoi impossible ; nouvel essai au prochain cycle')
            }
          }
        }
      }
    } catch {
      logger.error('[web-push] Cycle de surveillance interrompu')
    }
  }

  function poll() {
    if (activePoll || stopped) return activePoll
    activePoll = runPoll().finally(() => { activePoll = undefined })
    return activePoll
  }

  return {
    poll,
    start() {
      if (timer) return
      stopped = false
      const tick = async () => {
        const scheduled = timer
        await poll()
        if (timer === scheduled && !stopped) timer = setTimeout(tick, PUSH_POLL_INTERVAL_MS)
      }
      timer = setTimeout(tick, 0)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      timer = undefined
      return activePoll
    },
  }
}
