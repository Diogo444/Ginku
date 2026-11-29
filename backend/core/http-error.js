/** Erreur HTTP dont le message est destiné au client. Utiliser un texte contrôlé par le serveur. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError('Le statut d’une erreur HTTP doit être compris entre 400 et 599')
    }
    this.name = 'HttpError'
    this.status = status
  }
}
