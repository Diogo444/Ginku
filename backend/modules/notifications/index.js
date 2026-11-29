import webPush from 'web-push'
import { createSubscriptionStore } from './store.js'
import { createNotificationRouter } from './routes.js'
import { createPushWatcher } from './watcher.js'

export async function initializeWebPush(config, fetchPassages, logger = console) {
  if (!config) {
    logger.info('[web-push] Désactivé : configurez les trois variables VAPID pour activer les alertes Web')
    return { router: createNotificationRouter({ store: null }), watcher: null }
  }
  const { vapid, origins, storePath } = config
  const { subject, publicKey, privateKey } = vapid
  try {
    // Valider par une signature locale sans modifier la configuration globale de web-push.
    webPush.getVapidHeaders('https://example.invalid', subject, publicKey, privateKey, 'aes128gcm')
  } catch {
    // Certaines erreurs de la bibliothèque incluent la valeur fournie.
    throw new Error('Configuration VAPID invalide : vérifiez VAPID_SUBJECT, VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY')
  }
  const store = await createSubscriptionStore(storePath)
  const watcher = createPushWatcher({
    store, fetchPassages, logger,
    sendPush: (subscription, payload, options) => webPush.sendNotification(subscription, payload, { ...options, vapidDetails: vapid }),
  })
  return { router: createNotificationRouter({ store, publicKey, origins }), watcher }
}
