import { test, expect } from '@playwright/test'

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })

test.beforeEach(async ({ context }) => {
  await context.route('**/api/**', (route) => route.fulfill({ json: [] }))
})

for (const origin of ['/', '/lignes']) {
  test(`Luma : deux retours retrouvent ${origin} sans boucle`, async ({ page, baseURL }) => {
    await page.goto(origin)
    await page.getByRole('link', { name: 'Ouvrir mon profil' }).click()
    await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()

    // Deux passages pour vérifier que rouvrir le chat ne cumule pas les profils.
    for (let visit = 0; visit < 2; visit += 1) {
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Luma')
      const back = page.getByLabel('Retour à mon profil')
      await back.focus()
      await expect(back).toBeFocused()
      const bounds = await back.boundingBox()
      expect(bounds.width).toBeGreaterThanOrEqual(44)
      expect(bounds.height).toBeGreaterThanOrEqual(44)
      await back.press(visit === 0 ? 'Enter' : 'Space')
      await expect(page).toHaveURL(/\/profil$/)
      await expect(page.getByRole('heading', { name: 'Mon profil', exact: true })).toBeFocused()
      if (visit === 0) await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()
    }

    await page.getByRole('button', { name: 'Retour à la page précédente' }).click()
    await expect(page).toHaveURL(new URL(origin, baseURL).href)
  })
}

test('Luma : retour navigateur après le retour du chat et un rechargement', async ({ page }) => {
  await page.goto('/lignes')
  await page.getByRole('link', { name: 'Ouvrir mon profil' }).click()
  await page.getByRole('link', { name: /Accessibilité IA avec Luma/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Luma')
  await page.reload()
  await page.getByLabel('Retour à mon profil').click()
  await expect(page).toHaveURL(/\/profil$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/lignes$/)
})

test('Luma : ouverture directe, retour au profil puis à l’accueil', async ({ page, baseURL }) => {
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Retour à mon profil').click()
  await expect(page).toHaveURL(/\/profil$/)
  await page.getByRole('button', { name: 'Retour à la page précédente' }).click()
  await expect(page).toHaveURL(new URL('/', baseURL).href)
})

test('Luma : un historique externe ne fait pas quitter l’application', async ({ page, baseURL }) => {
  await page.route('https://external.example/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Page externe</title>',
  }))
  await page.goto('https://external.example/')
  await page.goto('/profil/accessibilite-ia')
  await page.getByLabel('Retour à mon profil').click()
  await expect(page).toHaveURL(/\/profil$/)
  await page.getByRole('button', { name: 'Retour à la page précédente' }).click()
  await expect(page).toHaveURL(new URL('/', baseURL).href)
})
