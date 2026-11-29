import { createApp } from './app.js'
import { loadConfig } from './config/env.js'

const config = loadConfig()
const { app, watcher } = await createApp(config)
let stopping = false

const server = app.listen(config.port, (error) => {
  if (error) throw error
  if (stopping) return
  console.log(`Server is running on port ${server.address().port}`)
  watcher?.start()
})

async function shutdown() {
  if (stopping) return
  stopping = true
  // Le délai protège le conteneur si une connexion ou un envoi reste bloqué.
  const deadline = setTimeout(() => {
    console.error('[http] Délai d’arrêt dépassé')
    process.exit(1)
  }, 10_000).unref()

  try {
    const closed = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    await Promise.all([closed, watcher?.stop()])
  } catch {
    console.error('[http] Arrêt incomplet')
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
    process.off('SIGTERM', shutdown)
    process.off('SIGINT', shutdown)
  }
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
