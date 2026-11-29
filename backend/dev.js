// Le port de développement est indépendant du PORT éventuellement défini dans le .env.
process.env.PORT = process.env.PORT?.trim() || '3001'

await import('./serveur.js')
