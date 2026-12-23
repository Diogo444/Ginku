import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('ancien lien véhicule : redirection et affichage des équipements', async ({ page, context }) => {
  await context.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url())
    const data = pathname.endsWith('/detailsVehicule/42') ? { numParc: '42', constructeur: 'Constructeur test' } : null
    return route.fulfill({ json: data })
  })
  await page.goto('/infos-transport/42?source=ancien#equipements')
  await expect(page).toHaveURL(/\/vehicules\/42\?source=ancien#equipements$/)
  await expect(page.getByRole('heading', { name: 'Infos véhicule' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Équipements' })).toBeVisible()
})

test.describe('arrêts proches', () => {
  test.use({
    geolocation: { latitude: 47.24, longitude: 6.02 },
    permissions: ['geolocation'],
    serviceWorkers: 'block',
  })

  test('horaires par arrêt et lien accessible vers Google Maps', async ({ page, context }) => {
    await context.route('**/api/**', (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname.endsWith('/getArretsProches')) {
        return route.fulfill({ json: [{ id: 'gps-test', nom: 'Arrêt de contrôle', latitude: 47.2401, longitude: 6.0201, accessibilite: 1 }] })
      }
      if (pathname.endsWith('/getTempsArret/gps-test')) {
        return route.fulfill({ json: { listeTemps: [{ idLigne: '1', numLignePublic: 'T1', destination: 'Gare', temps: '7 min', fiable: true }] } })
      }
      return route.fulfill({ status: 404, json: {} })
    })
    await page.goto('/proches')
    await expect(page.getByText('7 min', { exact: true })).toBeVisible()
    const link = page.getByRole('link', { name: 'Ouvrir l’itinéraire vers Arrêt de contrôle' })
    await expect(link).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=47.2401,6.0201')
    await link.focus()
    await expect(link).toBeFocused()
  })
})

test('profil : export JSON complet au clavier, sans modifier les données', async ({ page, context }) => {
  await mockApi(context)
  await page.goto('/profil')
  await expect(page.getByRole('button', { name: 'Exporter mes données', exact: true })).toBeVisible()
  const stored = JSON.parse(await page.evaluate(() => {
    localStorage.setItem('CapacitorStorage.export-test-preference', '{"enabled":true}')
    localStorage.setItem('ginku-profile-name', 'Élodie 🚋')
    localStorage.setItem('export-test-empty', '')
    localStorage.setItem('__proto__', 'valeur à conserver')
    localStorage.setItem('export-test-raw', '{JSON invalide')
    return JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])))
  }))
  const button = page.getByRole('button', { name: 'Exporter mes données', exact: true })
  await button.focus()
  const downloadEvent = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Exporter mes données ?' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('vos favoris, votre nom, vos réglages')
  await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Exporter', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  const download = await downloadEvent
  expect(download.suggestedFilename()).toMatch(/^ginku-sauvegarde-.*\.json$/)
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'))
  expect(backup).toMatchObject({ app: 'Ginku', version: 1, platform: 'web' })
  expect(Number.isNaN(Date.parse(backup.exportedAt))).toBe(false)
  expect(backup.storage.localStorage).toEqual(stored)
  expect(backup.storage.preferences['export-test-preference']).toBe('{"enabled":true}')
  expect(JSON.parse(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])))))).toEqual(stored)
  await expect(page.getByRole('status').filter({ hasText: 'Le téléchargement de votre sauvegarde JSON a été lancé.' })).toBeVisible()
  await expect(button).toBeEnabled()
  await expect(dialog).not.toBeVisible()
  await expect(button).toBeFocused()
})

test('profil : annuler la fenêtre d’export ne lit pas les données et ne télécharge rien', async ({ page, context }) => {
  await mockApi(context)
  await page.goto('/profil')
  const button = page.getByRole('button', { name: 'Exporter mes données', exact: true })
  await expect(button).toBeVisible()
  const downloads = []
  page.on('download', (download) => downloads.push(download))
  // La confirmation et l'annulation doivent fonctionner même si le stockage est indisponible.
  await page.evaluate(() => {
    Storage.prototype.getItem = function () { throw new Error('Stockage indisponible') }
  })
  for (const escape of [true, false]) {
    await button.click()
    const dialog = page.getByRole('dialog', { name: 'Exporter mes données ?' })
    await expect(dialog).toBeVisible()
    if (escape) await page.keyboard.press('Escape')
    else await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(button).toBeFocused()
    await expect(page.getByRole('alert')).toHaveCount(0)
  }
  expect(downloads).toHaveLength(0)
})

test('export : clic extérieur, contenu et glissements sans fermeture accidentelle', async ({ page, context }) => {
  await mockApi(context)
  await page.goto('/profil')
  const trigger = page.getByRole('button', { name: 'Exporter mes données', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Exporter mes données ?' })
  const title = dialog.getByRole('heading')
  await title.click()
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  await page.mouse.click(box.x + 12, box.y + 12)
  await expect(dialog).toBeVisible()
  const heading = await title.boundingBox()
  const inside = { x: heading.x + heading.width / 2, y: heading.y + heading.height / 2 }
  for (const [start, end] of [[inside, { x: 5, y: 5 }], [{ x: 5, y: 5 }, inside]]) {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y)
    await page.mouse.up()
    await expect(dialog).toBeVisible()
  }
  await page.mouse.click(5, 5)
  await expect(dialog).not.toBeVisible()
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL(/\/profil$/)
})

test.describe('export tactile', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test('un toucher sur le fond ferme la fenêtre et rend le focus', async ({ page, context }) => {
    await mockApi(context)
    await page.goto('/profil')
    const trigger = page.getByRole('button', { name: 'Exporter mes données', exact: true })
    await trigger.tap()
    const dialog = page.getByRole('dialog', { name: 'Exporter mes données ?' })
    await expect(dialog).toBeVisible()
    await page.touchscreen.tap(5, 5)
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
  })
})

test('profil : erreur de lecture pendant l’export puis nouvelle tentative', async ({ page, context }) => {
  await mockApi(context)
  await page.goto('/profil')
  await expect(page.getByRole('button', { name: 'Exporter mes données', exact: true })).toBeVisible()
  await page.evaluate(() => {
    const original = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      Storage.prototype.getItem = original
      throw new Error(`Lecture indisponible : ${key}`)
    }
    localStorage.setItem('export-error-test', 'test')
  })
  const button = page.getByRole('button', { name: 'Exporter mes données', exact: true })
  await button.click()
  const confirm = page.getByRole('dialog', { name: 'Exporter mes données ?' }).getByRole('button', { name: 'Exporter', exact: true })
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText('Impossible d’exporter vos données')
  await expect(confirm).toBeEnabled()
  const download = page.waitForEvent('download')
  await confirm.click()
  await download
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('profil : la fenêtre reste ouverte pendant l’enregistrement Android', async ({ page, context }) => {
  await mockApi(context)
  await page.addInitScript(() => {
    window.Capacitor = {
      PluginHeaders: [{ name: 'GinkuDataExport', methods: [{ name: 'save', rtype: 'promise' }] }],
      nativePromise: () => new Promise((resolve) => { window.finishTestExport = resolve }),
    }
  })
  await page.goto('/profil')
  await page.getByRole('button', { name: 'Exporter mes données', exact: true }).click()
  // Basculer uniquement l'export vers le pont simulé, après le démarrage Web.
  await page.evaluate(() => { window.androidBridge = {} })
  const dialog = page.getByRole('dialog', { name: 'Exporter mes données ?' })
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Export en cours…', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(dialog).toBeVisible()
  await expect.poll(() => page.evaluate(() => typeof window.finishTestExport)).toBe('function')
  await page.evaluate(() => window.finishTestExport({ cancelled: false }))
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Votre sauvegarde JSON a été enregistrée.' })).toBeVisible()
})

test('export Android : préférences natives, enregistrement, annulation et erreur', async ({ page }) => {
  // Isoler le service de l'application pour simuler uniquement le pont Capacitor.
  await page.route('**/export-test-blank', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="fr"><title>Export</title></html>' }))
  await page.goto('/export-test-blank')
  const result = await page.evaluate(async () => {
    window.androidBridge = {}
    let outcome = 'saved'
    let exported
    window.Capacitor = {
      PluginHeaders: [
        { name: 'Preferences', methods: ['keys', 'get'].map((name) => ({ name, rtype: 'promise' })) },
        { name: 'GinkuDataExport', methods: [{ name: 'save', rtype: 'promise' }] },
      ],
      nativePromise: async (plugin, method, options) => {
        if (plugin === 'Preferences') {
          return method === 'keys' ? { keys: ['ginku-theme'] } : { value: 'dark' }
        }
        exported = options
        if (outcome === 'failed') throw new Error('Écriture impossible')
        return { cancelled: outcome === 'cancelled' }
      },
    }
    localStorage.setItem('ginku-profile-name', 'Camille')
    localStorage.setItem('ginku-theme', 'light')
    const { exportUserData } = await import('/src/services/dataExport.js')
    const saved = await exportUserData()
    outcome = 'cancelled'
    const cancelled = await exportUserData()
    outcome = 'failed'
    let failed = false
    try { await exportUserData() } catch { failed = true }
    return { saved, cancelled, failed, exported }
  })
  expect(result).toMatchObject({ saved: 'saved', cancelled: 'cancelled', failed: true })
  expect(result.exported.filename).toMatch(/^ginku-sauvegarde-[0-9TZ-]+\.json$/)
  expect(JSON.parse(result.exported.data)).toMatchObject({
    platform: 'android',
    storage: {
      localStorage: { 'ginku-profile-name': 'Camille', 'ginku-theme': 'light' },
      preferences: { 'ginku-theme': 'dark' },
    },
  })
})

async function mockApi(context, delay = 0) {
  await context.route('**/api/**', async (route) => {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    await route.fulfill({ json: [] })
  })
}

function collectErrors(page) {
  const errors = []
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

test('développement : service worker actif et aucune erreur au démarrage', async ({ page, context }) => {
  await mockApi(context)
  const errors = collectErrors(page)
  await page.goto('/')
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return registration?.active?.scriptURL
  })).toContain('/dev-sw.js?dev-sw')
  const response = await page.request.get('/dev-sw.js?dev-sw')
  expect(response.headers()['content-type']).toMatch(/javascript/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('navigation rapide : annulation de l’accueil sans erreur ni requête héritée', async ({ page, context }) => {
  await mockApi(context, 500)
  const errors = collectErrors(page)
  const loading = page.waitForRequest((request) => request.url().includes('/getLingnes'))
  await page.goto('/')
  await loading
  await page.evaluate(async () => {
    const { default: router } = await import('/src/router/index.js')
    await router.push('/lignes')
    await router.push('/')
  })
  await expect(page.getByPlaceholder('Rechercher une ligne, un arrêt, un véhicule...')).toBeVisible()
  // Attend la fin des appels encore en vol, y compris ceux de la page quittée.
  await page.waitForTimeout(800)
  expect(errors).toEqual([])
})

test('API : annuler un consommateur ne doit pas annuler celui qui charge la même URL', async ({ page, context }) => {
  await mockApi(context, 200)
  await page.goto('/conditions-utilisation')
  const results = await page.evaluate(async () => {
    const { getArrets } = await import('/src/services/api.js')
    const first = new AbortController()
    const second = new AbortController()
    const one = getArrets(first.signal)
    const two = getArrets(second.signal)
    first.abort()
    return (await Promise.allSettled([one, two])).map((result) => ({
      status: result.status,
      code: result.reason?.code,
      data: result.value,
    }))
  })
  expect(results).toEqual([
    { status: 'rejected', code: 'ERR_CANCELED', data: undefined },
    { status: 'fulfilled', code: undefined, data: [] },
  ])
})

const line = { id: '101', numLignePublic: 'T1', libellePublic: 'Hauts du Chazal <> Chalezeule', modeTransport: 1, variantes: [{ id: '15-0' }] }

for (const [label, invalidResponse] of [
  ['page HTML', { contentType: 'text/html', body: '<!doctype html><title>Autre service</title>' }],
  ['objet JSON', { json: { error: 'Données indisponibles' } }],
]) {
  test(`lignes : ${label} rejeté, puis données affichées après Réessayer`, async ({ page, context }) => {
    let calls = 0
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await context.route('**/api/getLingnes', (route) => {
      calls += 1
      return route.fulfill(calls === 1 ? invalidResponse : { json: [line] })
    })
    const [request] = await Promise.all([
      page.waitForRequest('**/api/getLingnes'),
      page.goto('/lignes'),
    ])
    expect(new URL(request.url()).origin).toBe(new URL(page.url()).origin)
    await expect(page.getByRole('alert')).toContainText('Impossible de charger les lignes')
    await page.getByRole('button', { name: 'Réessayer le chargement' }).press('Enter')
    await expect(page.getByRole('heading', { name: 'Tramway' })).toBeVisible()
    expect(calls).toBe(2)
    expect(errors).toEqual([])
  })
}

test('accueil : les données invalides laissent la recherche par numéro accessible', async ({ page, context }) => {
  await context.route('**/api/**', (route) => route.fulfill({ json: { erreur: 'Réponse inattendue' } }))
  await page.goto('/')
  await expect(page.getByText('La recherche d’arrêts ou de lignes est temporairement indisponible.', { exact: false })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Rechercher une ligne, un arrêt ou un véhicule' })
  await search.fill('42')
  await expect(page.getByRole('link', { name: /Voir les informations du véhicule 42/i })).toBeVisible()
})

for (const [path, endpoint, message] of [
  ['/lignes', '/getLingnes', 'Impossible de charger les lignes'],
  ['/infos', '/etatLignes', 'Impossible de charger les informations trafic'],
]) {
  test(`${path} : panne API visible et chargement rétabli après Réessayer`, async ({ page, context }) => {
    let failing = true
    await context.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith(endpoint) && failing) {
        await route.fulfill({ status: 503, json: { error: 'Service indisponible' } })
      } else {
        await route.fulfill({ json: url.pathname.endsWith('/getLingnes') ? [line] : [] })
      }
    })
    await page.goto(path)
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(page.getByText('Réseau globalement fluide')).toHaveCount(0)
    failing = false
    await page.getByRole('button', { name: 'Réessayer le chargement' }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    if (path === '/lignes') await expect(page.getByRole('link', { name: `Ligne T1, ${line.libellePublic}` })).toBeVisible()
    else await expect(page.getByText('Réseau globalement fluide')).toBeVisible()
  })
}

test('lignes et perturbations : affiche les données renvoyées par le backend', async ({ page, context }) => {
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    let data = []
    if (path.endsWith('/getLingnes')) data = [line]
    if (path.endsWith('/etatLignes')) data = [{ idLigne: line.id, numLignePublic: 'T1', etat: 5 }]
    if (path.endsWith('/messages/101')) data = [{ id: 'travaux', titre: 'Travaux sur le tramway', texte: 'Arrêt temporairement déplacé' }]
    await route.fulfill({ json: data })
  })
  await page.goto('/lignes')
  await expect(page.getByRole('link', { name: `Ligne T1, ${line.libellePublic}` })).toBeVisible()
  await page.evaluate(async () => {
    const { default: router } = await import('/src/router/index.js')
    await router.push('/infos')
  })
  await expect(page.getByText('Travaux sur le tramway')).toBeVisible()
  await expect(page.getByText('1 perturbation en cours')).toBeVisible()
})

test('profil : accès au clavier, thème local persistant et réglages', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockApi(context)
  await page.goto('/')
  const profileLink = page.getByRole('link', { name: 'Ouvrir mon profil' })
  await profileLink.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/profil$/)
  await expect(page.getByRole('heading', { name: 'Mon profil' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Alex Martin' })).toBeVisible()
  const requests = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url())
  })
  const theme = page.getByRole('combobox', { name: 'Thème' })
  await theme.focus()
  await page.keyboard.press('Home')
  await expect(theme).toHaveValue('light')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.screenshot({ path: 'test-results/profile-light-mobile.png', fullPage: true })
  await page.keyboard.press('End')
  await expect(theme).toHaveValue('dark')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('CapacitorStorage.ginku-theme'))).toBe('dark')
  await page.screenshot({ path: 'test-results/profile-dark-mobile.png', fullPage: true })
  await expect(page.getByRole('switch', { name: 'Contraste élevé' })).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Bientôt')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.reload()
  await expect(theme).toHaveValue('dark')
  await theme.selectOption('light')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  expect(requests).toEqual([])
})

test('profil : modifie le nom au clavier, le conserve localement et permet d’annuler', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await mockApi(context)
  const requests = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url())
  })
  await page.goto('/profil')
  const edit = page.getByRole('button', { name: 'Modifier le nom' })
  await edit.focus()
  await page.keyboard.press('Enter')
  const name = page.getByRole('textbox', { name: 'Nom ou pseudo' })
  await expect(name).toBeFocused()
  await name.fill('Élodie Dupont')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Élodie Dupont' })).toBeVisible()
  await expect(edit).toBeFocused()
  expect(await page.evaluate(() => localStorage.getItem('ginku-profile-name'))).toBe('Élodie Dupont')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Élodie Dupont' })).toBeVisible()
  await edit.click()
  await name.fill('Autre nom')
  await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Élodie Dupont' })).toBeVisible()
  await edit.click()
  await name.fill('   ')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('Saisissez un nom ou un pseudo.')
  await expect(name).toBeFocused()
  await name.fill('Voyageur'.repeat(10))
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/profile-name-mobile.png', fullPage: true })
  expect(requests).toEqual([])
})

test('profil : signale un refus de localStorage sans perdre la saisie ni le nom précédent', async ({ page, context }) => {
  await mockApi(context)
  await context.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'ginku-profile-name') throw new DOMException('Stockage bloqué', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  await page.goto('/profil')
  await page.getByRole('button', { name: 'Modifier le nom' }).click()
  await page.getByRole('textbox', { name: 'Nom ou pseudo' }).fill('Mon pseudo')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Enregistrement impossible')
  await expect(page.getByRole('textbox', { name: 'Nom ou pseudo' })).toHaveValue('Mon pseudo')
  await expect(page.getByRole('heading', { name: 'Alex Martin' })).toBeVisible()
})

test('accueil : affiche le pseudo enregistré après modification et rechargement', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  // Le bouton de profil doit tenir sur un petit écran même hors connexion aux polices.
  await context.route('https://fonts.googleapis.com/**', route => route.abort())
  await mockApi(context)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Bonjour', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Ouvrir mon profil' }).click()
  await page.getByRole('button', { name: 'Modifier le nom' }).click()
  const nickname = 'Voyageur'.repeat(10)
  await page.getByRole('textbox', { name: 'Nom ou pseudo' }).fill(nickname)
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await page.getByRole('link', { name: 'Aller à Favoris' }).click()
  await expect(page.getByRole('heading', { name: `Bonjour ${nickname}`, exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(page.getByRole('link', { name: 'Ouvrir mon profil' })).toBeInViewport()
  await page.reload()
  await expect(page.getByRole('heading', { name: `Bonjour ${nickname}`, exact: true })).toBeVisible()
})

async function checkEnhancedContrast(page, minimum = 7) {
  const samples = await page.locator('h1, h2, h3, p, label, button, select, footer a, nav a, [data-line-badge]').evaluateAll((elements) => {
    function rgb(color) { return color.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0] }
    function luminance(channels) {
      const values = channels.slice(0, 3).map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2]
    }
    return elements.filter((element) => element.getClientRects().length && element.textContent.trim()).map((element) => {
      let background = [255, 255, 255]
      for (let parent = element; parent; parent = parent.parentElement) {
        const color = rgb(getComputedStyle(parent).backgroundColor)
        if (color.length === 3 || color[3] === 1) { background = color; break }
      }
      const text = luminance(rgb(getComputedStyle(element).color))
      const surface = luminance(background)
      return { text: element.textContent.trim().slice(0, 60), ratio: (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05) }
    })
  })
  for (const sample of samples) expect(sample.ratio, sample.text).toBeGreaterThanOrEqual(minimum)
}

for (const theme of ['light', 'dark']) {
  test(`contraste élevé ${theme} : clavier, lisibilité, persistance et retour au mode normal`, async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await context.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      let data = []
      if (path.endsWith('/getLingnes')) data = [{ ...line, couleurFond: '00A5C2', couleurTexte: 'FFFFFF' }]
      if (path.endsWith('/etatLignes')) data = [{ idLigne: line.id, numLignePublic: 'T1', etat: 5 }]
      if (path.endsWith('/messages/101')) data = [{ id: 'travaux', titre: 'Travaux sur le tramway', texte: 'Arrêt temporairement déplacé' }]
      await route.fulfill({ json: data })
    })
    await page.goto('/profil')
    await page.getByRole('combobox', { name: 'Thème' }).selectOption(theme)
    const toggle = page.getByRole('switch', { name: 'Contraste élevé' })
    await toggle.focus()
    await page.keyboard.press('Space')
    await expect(toggle).toBeEnabled()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveClass(/high-contrast/)
    await checkEnhancedContrast(page)
    const focus = await toggle.evaluate((element) => getComputedStyle(element).outlineWidth)
    expect(focus).toBe('3px')
    await page.screenshot({ path: `test-results/contrast-${theme}-mobile.png`, fullPage: true })
    // Toute la carte réagit, y compris son bord et la représentation du switch.
    await toggle.click({ position: { x: 8, y: 8 } })
    await expect(toggle).toBeEnabled()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.locator('.contrast-switch-thumb').click()
    await expect(toggle).toBeEnabled()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.reload()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('link', { name: 'Aller à Lignes' }).click()
    await expect(page.locator('[data-line-badge]')).toBeVisible()
    await checkEnhancedContrast(page)
    await page.getByRole('link', { name: 'Aller à Infos' }).click()
    await expect(page.getByText('Travaux sur le tramway')).toBeVisible()
    await checkEnhancedContrast(page)
    await page.getByRole('link', { name: 'Ouvrir mon profil' }).click()
    await page.getByRole('combobox', { name: 'Thème' }).selectOption(theme === 'light' ? 'dark' : 'light')
    await checkEnhancedContrast(page)
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(toggle).toBeEnabled()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(page.locator('html')).not.toHaveClass(/high-contrast/)
    await page.reload()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
  })
}

test('contraste : refus de sauvegarde signalé sans conserver un état trompeur', async ({ page, context }) => {
  await mockApi(context)
  await context.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.ginku-high-contrast') throw new DOMException('Stockage bloqué', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  await page.goto('/profil')
  const toggle = page.getByRole('switch', { name: 'Contraste élevé' })
  await toggle.click()
  await expect(page.getByRole('alert')).toContainText('Le contraste n’a pas pu être enregistré')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('html')).not.toHaveClass(/high-contrast/)
})

test('profil : cartes légales accessibles au clavier et liens retirés du footer', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await mockApi(context)
  await page.goto('/profil')
  const legal = page.getByRole('navigation', { name: 'Informations légales' })
  await expect(legal).toBeVisible()
  await expect(page.getByRole('contentinfo').getByRole('link', { name: /confidentialité|Conditions/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  for (const [title, path] of [
    ['Politique de confidentialité', '/politique-confidentialite'],
    ['Conditions d’utilisation', '/conditions-utilisation'],
  ]) {
    const link = legal.getByRole('link', { name: new RegExp(title) })
    const size = await link.boundingBox()
    expect(size.height).toBeGreaterThanOrEqual(44)
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeFocused()
    await page.getByRole('button', { name: 'Retour à la page précédente' }).click()
    await expect(page).toHaveURL(/\/profil$/)
  }
})

test('recherche : suggestions accessibles par Tabulation et fermeture avec Échap', async ({ page, context }) => {
  await context.route('**/api/**', (route) => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/getLingnes') ? [line] : [] }))
  await page.goto('/')
  const search = page.getByRole('searchbox', { name: 'Rechercher une ligne, un arrêt ou un véhicule' })
  await expect(search).toBeEnabled()
  await search.fill('T1')
  const result = page.getByRole('link', { name: 'Aller à Ligne T1', exact: true })
  await expect(result).toBeVisible()
  await search.press('Tab')
  await expect(result).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
  await expect(result).not.toBeVisible()
  await page.getByRole('link', { name: 'Ouvrir mon profil' }).click()
  await expect(page.getByRole('link', { name: 'Contacter le support' })).toHaveAttribute('href', 'mailto:ginku@diogo-andrade.org')
})

const lumaContext = (turn) => `00000000-0000-4000-8000-${String(turn).padStart(12, '0')}`

test('Accessibilité IA : conversation au clavier depuis le profil', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const questions = []
  await page.route('**/api/luma', (route) => {
    questions.push(route.request().postDataJSON())
    return route.fulfill({ json: { reply: 'Réponse de Luma ' + questions.length, contextId: lumaContext(questions.length) } })
  })
  await page.goto('/profil')
  await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).press('Enter')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log', { name: 'Conversation' })
  await page.getByRole('button', { name: 'Renforcer le contraste' }).press('Enter')
  await expect(input).toBeFocused()
  await expect(log).toContainText('Réponse de Luma 1')
  await log.getByRole('switch').press('Space')
  await expect(log.getByRole('switch')).toBeChecked()
  await input.fill('   ')
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeDisabled()
  await input.fill('Comment passer en mode sombre ?')
  await input.press('Enter')
  await expect(log).toContainText('Réponse de Luma 2')
  await log.getByRole('combobox', { name: 'Thème' }).selectOption('dark')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await input.fill('Où est l’arrêt le plus proche ?')
  await input.press('Enter')
  await expect(log).toContainText('Réponse de Luma 3')
  expect(questions.map(({ message, contextId, actionResults }) => ({ message, contextId, actionResults }))).toEqual([
    { message: 'Renforcer le contraste', contextId: null, actionResults: [] },
    { message: 'Comment passer en mode sombre ?', contextId: lumaContext(1), actionResults: [] },
    { message: 'Où est l’arrêt le plus proche ?', contextId: lumaContext(2), actionResults: [] },
  ])
  await expect(log.getByRole('link')).toHaveCount(0)
  await input.fill('x'.repeat(500))
  await input.press('Enter')
  await expect(log).toContainText('Réponse de Luma 4')
  await expect(log).toContainText('x'.repeat(500))
  await expect(input).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await page.getByRole('button', { name: 'Retour à mon profil' }).press('Enter')
  await expect(page).toHaveURL(/\/profil$/)
})

test('Accessibilité IA : envoi après réduction de la hauteur disponible', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.route('**/api/luma', (route) => route.fulfill({ json: { reply: 'Utilisez le sélecteur de thème.' } }))
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const send = page.getByRole('button', { name: 'Envoyer' })
  await input.fill('Changer de thème')
  await page.setViewportSize({ width: 360, height: 360 })
  await expect(send).toBeInViewport({ ratio: 1 })
  await input.press('Tab')
  await expect(send).toBeFocused()
  await expect(send).toHaveCSS('outline-style', 'solid')
  const box = await send.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.getByRole('log')).toContainText('Changer de thème')
  await expect(input).toHaveValue('')
})

test('Accessibilité IA : attente, erreur et nouvel essai sans perdre le brouillon', async ({ page }) => {
  const calls = []
  let respond
  const waiting = new Promise((resolve) => { respond = resolve })
  await page.route('**/api/luma', async (route) => {
    calls.push(route.request().postDataJSON())
    if (calls.length === 1) {
      await waiting
      return route.fulfill({ status: 503, json: { error: 'Détail interne' } })
    }
    return route.fulfill({ json: { reply: 'Appuyez sur Tab.\n<b>Suite</b>' } })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  await input.fill('  Comment naviguer ?  ')
  await input.press('Enter')
  await expect(log).toContainText('Luma prépare sa réponse')
  await input.fill('Brouillon')
  await input.press('Enter')
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Nouvelle conversation' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Changer de thème' })).toHaveCount(0)
  respond()
  await expect(log).toContainText('temporairement indisponible')
  await expect(log).not.toContainText('Détail interne')
  await log.getByRole('button', { name: 'Réessayer' }).press('Enter')
  await expect(log).toContainText('<b>Suite</b>')
  await expect(log.locator('b')).toHaveCount(0)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Brouillon')
  await expect(log.getByText('Comment naviguer ?', { exact: false })).toHaveCount(1)
  expect(calls.map(({ message, contextId, actionResults }) => ({ message, contextId, actionResults }))).toEqual([
    { message: 'Comment naviguer ?', contextId: null, actionResults: [] },
    { message: 'Comment naviguer ?', contextId: null, actionResults: [] },
  ])
})

test('Accessibilité IA : actions combinées, confirmation et persistance dans le profil', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  const calls = []
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    calls.push(body)
    if (body.message === null) {
      const dark = body.actionResults[0]?.status === 'saved' && calls.length <= 2
      return route.fulfill({ json: {
        reply: dark ? 'Le thème sombre et le contraste élevé sont activés.' : 'Le thème clair et le contraste élevé désactivé sont appliqués.',
        contextId: lumaContext(calls.length),
      } })
    }
    const enabled = calls.length === 1
    return route.fulfill({ json: {
      reply: 'Réglages appliqués sur votre appareil.',
      contextId: lumaContext(calls.length),
      actions: [
        { name: 'set_theme', theme: enabled ? 'dark' : 'light' },
        { name: 'set_high_contrast', enabled },
      ],
    } })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  // Les actions sont reconnues grâce à leur nom, même sans les mots des raccourcis.
  await input.fill('Adapte mon affichage pour la soirée.')
  await input.press('Enter')
  await expect(log).toContainText('Le thème sombre et le contraste élevé sont activés.')
  await expect(log.getByRole('combobox', { name: 'Thème' })).toHaveValue('dark')
  await expect(log.getByRole('switch', { name: 'Contraste élevé' })).toBeChecked()
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await expect(page.locator('html')).toHaveClass(/high-contrast/)
  await expect(input).toBeFocused()
  await input.fill('Annule ces deux changements.')
  await input.press('Enter')
  await expect(log).toContainText('Le thème clair et le contraste élevé désactivé sont appliqués.')
  await page.getByRole('button', { name: 'Retour à mon profil' }).click()
  await expect(page.getByRole('combobox', { name: 'Thème' })).toHaveValue('light')
  await expect(page.getByRole('switch', { name: 'Contraste élevé' })).not.toBeChecked()
  await page.reload()
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  await expect(page.locator('html')).not.toHaveClass(/high-contrast/)
  expect(calls).toHaveLength(4)
  expect(calls[1]).toMatchObject({
    message: null,
    contextId: lumaContext(1),
    actionResults: [
      { name: 'set_theme', status: 'saved' },
      { name: 'set_high_contrast', status: 'saved' },
    ],
  })
  expect(calls[2]).toMatchObject({
    message: 'Annule ces deux changements.',
    contextId: lumaContext(2),
    actionResults: [],
  })
})

test('Accessibilité IA : un lot invalide ne modifie aucun réglage local', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.route('**/api/luma', (route) => route.fulfill({ json: {
    reply: 'Réglages.',
    actions: [
      { name: 'set_theme', theme: 'dark' },
      { name: 'set_high_contrast', enabled: 'false' },
    ],
  } }))
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Votre message').fill('Adapte mon affichage.')
  await page.getByLabel('Votre message').press('Enter')
  await expect(page.getByRole('log')).toContainText('Luma a proposé un réglage non valide.')
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  await expect(page.locator('html')).not.toHaveClass(/high-contrast/)
})

test('Accessibilité IA : confirme chaque résultat réel en cas d’échec de sauvegarde', async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await context.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.ginku-high-contrast') throw new DOMException('Stockage bloqué', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  const calls = []
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    calls.push(body)
    if (body.message === null) {
      return route.fulfill({ json: { reply: 'Le thème sombre est activé, mais le contraste a échoué.', contextId: lumaContext(2) } })
    }
    return route.fulfill({ json: {
      reply: 'Réglages.',
      contextId: lumaContext(1),
      actions: [
        { name: 'set_theme', theme: 'dark' },
        { name: 'set_high_contrast', enabled: true },
      ],
    } })
  })
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Votre message').fill('Adapte mon affichage.')
  await page.getByLabel('Votre message').press('Enter')
  const log = page.getByRole('log')
  await expect(log).toContainText('Le thème sombre est activé, mais le contraste a échoué.')
  await expect(log.getByRole('switch', { name: 'Contraste élevé' })).not.toBeChecked()
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await expect(page.locator('html')).not.toHaveClass(/high-contrast/)
  expect(calls[1]).toMatchObject({
    message: null,
    contextId: lumaContext(1),
    actionResults: [
      { name: 'set_theme', status: 'saved' },
      { name: 'set_high_contrast', status: 'failed' },
    ],
  })
})

test('Accessibilité IA : nouvelle conversation, départ de la page et reprise après expiration', async ({ page }) => {
  const calls = []
  await page.route('**/api/luma', (route) => {
    calls.push(route.request().postDataJSON())
    if (calls.length === 2) return route.fulfill({ status: 409, json: { error: 'Expiré' } })
    return route.fulfill({ json: { reply: 'Réponse ' + calls.length, contextId: lumaContext(calls.length) } })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  await input.fill('Première conversation')
  await input.press('Enter')
  await expect(log).toContainText('Réponse 1')
  await input.fill('Suite')
  await input.press('Enter')
  await expect(log).toContainText('La mémoire de Luma a expiré')
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeDisabled()
  await page.getByRole('button', { name: 'Nouvelle conversation' }).press('Enter')
  await expect(log).not.toContainText('Première conversation')
  await expect(input).toBeFocused()
  await input.fill('Nouveau contexte')
  await input.press('Enter')
  await expect(log).toContainText('Réponse 3')
  await page.getByRole('button', { name: 'Retour à mon profil' }).click()
  await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()
  await expect(log).toContainText('Nouveau contexte')
  await input.fill('Après navigation')
  await input.press('Enter')
  await expect(log).toContainText('Réponse 4')
  expect(calls.map(({ contextId }) => contextId)).toEqual([null, lumaContext(1), null, lumaContext(3)])
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click()
  await expect(log).not.toContainText('Nouveau contexte')
  expect(await page.evaluate(() => localStorage.getItem('ginku-luma-conversation'))).toBeNull()
})

test('Accessibilité IA : couleurs demandées, contraste corrigé, mémoire et persistance', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  const calls = []
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    if (body.message === null) {
      return route.fulfill({ status: 503, json: { error: 'Repli local' } })
    }
    calls.push(body)
    const actions = [
      { name: 'set_theme_colors', colors: {
        background: '#000000', text: '#FFFFFF', surface: '#FF0000', surfaceText: '#0000FF',
        button: '#FFFF00', buttonText: '#FFFFFF', accent: '#000000', border: '#000000',
        navigation: '#FFFFFF', navigationText: '#FFFFFF',
      } },
      { name: 'set_theme_colors', colors: { background: '#FFFFFF' } },
      { name: 'reset_theme_colors' },
    ]
    return route.fulfill({ json: { reply: 'Couleurs.', contextId: lumaContext(calls.length), actions: [actions[calls.length - 1]] } })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  await input.fill('Fond noir, texte blanc, cartes rouges et boutons jaunes.')
  await input.press('Enter')
  await expect(log).toContainText('La palette personnalisée est appliquée.')
  await expect(log).toContainText('Couleurs ajustées pour la lisibilité')
  await expect(page.locator('html')).toHaveClass(/custom-theme/)
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(page.getByRole('button', { name: 'Envoyer' })).toHaveCSS('background-color', 'rgb(255, 255, 0)')
  await checkEnhancedContrast(page, 4.5)

  await input.fill('Mets maintenant le fond en blanc.')
  await input.press('Enter')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(log).toContainText('Texte principal #')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.ginku-custom-colors')).background)).toBe('#FFFFFF')
  const previous = calls[1].actionResults[0]
  expect(previous.colors).toMatchObject({ background: '#000000', text: '#FFFFFF', surface: '#FF0000', button: '#FFFF00' })
  expect(previous.colors.surfaceText).not.toBe('#0000FF')
  expect(previous.colors.buttonText).not.toBe('#FFFFFF')
  expect(calls[1].appearance.colors).toMatchObject(previous.colors)
  await checkEnhancedContrast(page, 4.5)

  await page.getByRole('button', { name: 'Retour à mon profil' }).click()
  await expect(page.getByRole('combobox', { name: 'Thème' })).toHaveValue('custom')
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/custom-theme/)
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await checkEnhancedContrast(page, 4.5)
  await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()
  await input.fill('Rétablis les couleurs d’origine.')
  await input.press('Enter')
  await expect(log).toContainText('Les couleurs d’origine sont rétablies.')
  await expect(page.locator('html')).not.toHaveClass(/custom-theme/)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('CapacitorStorage.ginku-custom-colors'))).toBeNull()
})

test('Profil : personnalisation manuelle, priorité du contraste élevé et retour au thème standard', async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await mockApi(context)
  await page.goto('/profil')
  await page.locator('summary').filter({ hasText: 'Couleurs personnalisées' }).press('Enter')
  await page.getByLabel('Fond de page', { exact: true }).fill('#FF0000')
  await page.getByLabel('Texte principal', { exact: true }).fill('#0000FF')
  await page.getByRole('button', { name: 'Appliquer les couleurs' }).press('Enter')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 0, 0)')
  await expect(page.getByLabel('Texte principal', { exact: true })).not.toHaveValue('#0000FF')
  await checkEnhancedContrast(page, 4.5)
  const contrast = page.getByRole('switch', { name: 'Contraste élevé' })
  await contrast.click()
  await expect(page.locator('html')).toHaveClass(/high-contrast/)
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await contrast.click()
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 0, 0)')
  await page.getByRole('combobox', { name: 'Thème' }).selectOption('dark')
  await expect(page.locator('html')).not.toHaveClass(/custom-theme/)
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
})

test('Luma : texte noir sur un thème sombre produit des surfaces claires distinctes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.route('**/api/luma', (route) => {
    if (route.request().postDataJSON().message === null) {
      return route.fulfill({ status: 503, json: { error: 'Repli local' } })
    }
    return route.fulfill({ json: {
      reply: 'Couleurs.', contextId: lumaContext(1), actions: [{ name: 'set_theme_colors', colors: { text: '#000000' } }],
    } })
  })
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Votre message').fill('Mets le texte en noir.')
  await page.getByLabel('Votre message').press('Enter')
  await expect(page.getByRole('log')).toContainText('La palette personnalisée est appliquée.')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(248, 250, 252)')
  await expect(page.getByRole('heading', { name: 'Luma · Accessibilité IA' })).toHaveCSS('color', 'rgb(0, 0, 0)')
  await expect(page.getByRole('button', { name: 'Envoyer' })).toHaveCSS('background-color', 'rgb(197, 45, 69)')
  await checkEnhancedContrast(page, 4.5)
  await page.getByRole('button', { name: 'Retour à mon profil' }).click()
  await expect(page.locator('.bottom-nav')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})

test('Luma : liens, icônes, champs et présentation sont personnalisés indépendamment', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  const calls = []
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    if (body.message === null) return route.fulfill({ status: 503, json: { error: 'Repli local' } })
    calls.push(body)
    return route.fulfill({ json: { reply: 'Apparence.', contextId: lumaContext(calls.length),
      actions: calls.length === 1 ? [
        { name: 'set_theme_colors', colors: { icon: '#008000', link: '#0000FF', heading: '#800080', input: '#FFFFCC', inputText: '#000000', secondaryButton: '#DDDDFF' } },
        { name: 'set_interface_style', style: { textSize: 20, headingSize: 30, iconSize: 30, buttonHeight: 56, buttonRadius: 4, buttonTextSize: 18, linkSize: 18, underlineLinks: true, fieldTextSize: 22 } },
      ] : [{ name: 'reset_interface_style' }, { name: 'reset_theme_colors' }],
    } })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  await input.fill('Personnalise les éléments de Ginku.')
  await input.press('Enter')
  await expect(log).toContainText('Présentation personnalisée')
  const heading = page.getByRole('heading', { name: 'Luma · Accessibilité IA' })
  await expect(heading).toHaveCSS('font-size', '30px')
  await expect(heading).toHaveCSS('color', 'rgb(128, 0, 128)')
  await expect(input).toHaveCSS('font-size', '22px')
  await expect(input).toHaveCSS('background-color', 'rgb(255, 255, 204)')
  const send = page.getByRole('button', { name: 'Envoyer' })
  await expect(send).toHaveCSS('min-height', '56px')
  await expect(send).toHaveCSS('border-radius', '4px')
  await expect(send).toHaveCSS('font-size', '18px')
  await expect(page.locator('header .material-icons-round')).toHaveCSS('font-size', '30px')
  await expect(page.locator('header .material-icons-round')).toHaveCSS('color', 'rgb(0, 128, 0)')
  await expect(page.getByRole('button', { name: 'Nouvelle conversation' })).toHaveCSS('background-color', 'rgb(221, 221, 255)')
  await checkEnhancedContrast(page, 4.5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.reload()
  await expect(heading).toHaveCSS('font-size', '30px')
  await expect(input).toHaveCSS('font-size', '22px')
  await page.getByRole('button', { name: 'Retour à mon profil' }).click()
  await expect(page.locator('footer a').first()).toHaveCSS('color', 'rgb(0, 0, 255)')
  await expect(page.locator('footer a').first()).toHaveCSS('font-size', '18px')
  await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()
  await input.fill('Rétablis toute la présentation.')
  await input.press('Enter')
  await expect(log).toContainText('La présentation d’origine est rétablie.')
  await expect(page.locator('html')).not.toHaveAttribute('data-interface-style')
  await expect(page.locator('html')).not.toHaveClass(/custom-theme/)
})

test('Luma : diffusion SSE des réponses, erreur en cours de flux et reprise', async ({ page }) => {
  const calls = []
  await page.route('**/api/luma', (route) => {
    calls.push({
      accept: route.request().headers().accept,
      body: route.request().postDataJSON(),
    })
    if (calls.length === 1) {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: [
          'event: delta\ndata: {"text":"Début "}\n\n',
          'event: error\ndata: {"status":504,"error":"Luma est temporairement indisponible."}\n\n',
        ].join(''),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: [
        'event: delta\ndata: {"text":"Utilisez Tab "}\n\n',
        'event: delta\ndata: {"text":"pour naviguer."}\n\n',
        `event: done\ndata: ${JSON.stringify({ reply: 'Utilisez Tab pour naviguer.', contextId: lumaContext(1) })}\n\n`,
      ].join(''),
    })
  })
  await page.goto('/profil/accessibilite-ia')
  const input = page.getByLabel('Votre message')
  const log = page.getByRole('log')
  const status = page.getByRole('status')
  await input.fill('Comment naviguer au clavier ?')
  await input.press('Enter')
  await expect(log).toContainText('Luma a mis trop de temps à répondre.')
  await expect(log.getByRole('alert')).toContainText('Luma a mis trop de temps à répondre.')
  await log.getByRole('button', { name: 'Réessayer' }).press('Enter')
  await expect(log).toContainText('Utilisez Tab pour naviguer.')
  await expect(status).toHaveText('Luma : Utilisez Tab pour naviguer.')
  await expect(log.locator('[aria-live="off"]')).toHaveCount(1)
  await expect(log.locator('[aria-busy="true"]')).toHaveCount(0)
  expect(calls[0].accept).toContain('text/event-stream')
  expect(calls).toHaveLength(2)
})

test('Luma : ergonomie sur très petit écran (320 px), accueil compact et barre de saisie accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route('**/api/luma', (route) => route.fulfill({
    json: { reply: 'Réponse concise sur mobile.', contextId: lumaContext(1) },
  }))
  await page.goto('/profil/accessibilite-ia')
  await expect(page.locator('footer')).toHaveCount(0)
  await expect(page.locator('.bottom-nav')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Bonjour, je suis Luma !' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Changer de thème' })).toBeVisible()
  await expect(page.getByText('Confidentialité et mémoire temporaire (30 min)')).toBeVisible()
  const input = page.getByLabel('Votre message')
  const send = page.getByRole('button', { name: 'Envoyer' })
  await expect(input).toBeInViewport()
  await expect(send).toBeInViewport()
  const [inputBox, sendBox] = await Promise.all([input.boundingBox(), send.boundingBox()])
  expect(inputBox.width).toBeGreaterThan(220)
  expect(sendBox.width).toBeLessThanOrEqual(48)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await input.fill('Bonjour Luma')
  await send.click()
  await expect(page.getByRole('log')).toContainText('Réponse concise sur mobile.')
  await expect(page.getByRole('heading', { name: 'Bonjour, je suis Luma !' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Changer de thème' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nouvelle conversation' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.getByRole('button', { name: 'Nouvelle conversation' }).click()
  await expect(page.getByRole('button', { name: 'Changer de thème' })).toBeVisible()
})

test('Luma : tailles de texte indépendantes pour horaires, arrêts, destinations et texte secondaire', async ({ page, context }) => {
  await context.route('**/api/getTempsLieu/**', (route) => route.fulfill({
    json: {
      nomExact: 'Gare Viotte',
      listeTemps: [{
        idArret: 'arret-1',
        idLigne: '1',
        numLignePublic: 'T1',
        couleurFond: 'C52D45',
        couleurTexte: 'FFFFFF',
        destination: 'Hauts du Chazal',
        modeTransport: 1,
        temps: '4 min',
        tempsRestant: '4 min',
      }],
    },
  }))
  await context.route('**/api/getVariantesDesservantArret/**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    if (body.message === null) {
      return route.fulfill({
        json: { reply: 'J’ai mis les horaires à 48 px, les arrêts à 22 px, les destinations à 20 px et le texte secondaire à 16 px.', contextId: lumaContext(2) },
      })
    }
    return route.fulfill({
      json: {
        reply: 'Tailles ajustées.',
        contextId: lumaContext(1),
        actions: [{
          name: 'set_interface_style',
          style: {
            scheduleTextSize: 48,
            stopTextSize: 22,
            destinationTextSize: 20,
            secondaryTextSize: 16,
            buttonTextSize: 15,
          },
        }],
      },
    })
  })
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Votre message').fill('Mets les horaires en 48 px, les arrêts en 22 px, les destinations en 20 px et le texte secondaire en 16 px.')
  await page.getByLabel('Votre message').press('Enter')
  await expect(page.getByRole('log')).toContainText('J’ai mis les horaires à 48 px')

  await page.goto('/arret/Gare%20Viotte')
  await expect(page.getByRole('heading', { name: 'Gare Viotte' })).toHaveCSS('font-size', '22px')
  await expect(page.locator('[data-ui-role="destination"]').first()).toHaveCSS('font-size', '20px')
  await expect(page.locator('[data-ui-role="schedule"]').first()).toHaveCSS('font-size', '48px')
})

test('Luma : surcharge hiérarchique ciblée sur les favoris sans modifier les autres pages', async ({ page, context }) => {
  await mockApi(context)
  await page.route('**/api/luma', (route) => {
    const body = route.request().postDataJSON()
    if (body.message === null) {
      return route.fulfill({ json: { reply: 'C’est fait pour les favoris !', contextId: lumaContext(2) } })
    }
    return route.fulfill({
      json: {
        reply: 'Réglages appliqués.',
        contextId: lumaContext(1),
        actions: [{
          name: 'set_scoped_style',
          changes: [{ scope: 'favorites', target: 'heading', style: { fontSize: 13, borderWidth: 3, borderStyle: 'solid', borderColor: '#FF00AA' } }],
        }],
      },
    })
  })
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Votre message').fill('Réduis le titre Mes Favoris à 13 px avec un contour rose de 3 px.')
  await page.getByLabel('Votre message').press('Enter')
  await expect(page.getByRole('log')).toContainText('C’est fait pour les favoris !')

  await page.goto('/')
  const favHeading = page.getByRole('heading', { name: 'Mes Favoris' })
  await expect(favHeading).toHaveCSS('font-size', '13px')
  await expect(favHeading).toHaveCSS('border-top-width', '3px')
  await expect(favHeading).toHaveCSS('border-top-style', 'solid')
  await expect(favHeading).toHaveCSS('border-top-color', 'rgb(255, 0, 170)')
  await page.reload()
  await expect(favHeading).toHaveCSS('font-size', '13px')
  await expect(favHeading).toHaveCSS('border-top-width', '3px')

  await page.goto('/profil')
  await expect(page.getByRole('heading', { name: 'Mon profil' })).not.toHaveCSS('font-size', '13px')
})
