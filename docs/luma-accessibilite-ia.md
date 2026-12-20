# Luma · Accessibilité IA

Luma est l’assistante d’accessibilité intégrée à Ginku (`/profil/accessibilite-ia`).
Elle aide à utiliser l’application au clavier ou au lecteur d’écran et peut ajuster
directement les réglages d’apparence sur l’appareil (thème, contraste élevé, couleurs
personnalisées et présentation).

## Streaming des réponses (SSE)

Le point d’entrée `POST /api/luma` prend en charge la diffusion progressive des réponses
via **Server-Sent Events** tout en conservant une rétrocompatibilité JSON :

- **Négociation de contenu** :
  - Si l’en-tête `Accept` contient `text/event-stream`, le backend appelle l’Interactions API
    de Google Gemini avec `stream: true` (`backend/clients/gemini.js`, `generateStream`) et
    renvoie un flux `text/event-stream; charset=utf-8` (`Cache-Control: no-store, no-transform`,
    `X-Accel-Buffering: no`).
  - Sinon, le backend renvoie la réponse JSON classique `{ reply, actions?, contextId? }`.
- **Événements SSE émis** :
  - `event: delta` → `{"text": "..."}` : fragment incrémental de texte issu d’une étape `model_output`.
  - `event: done` → `{"reply": "...", "actions": [...], "contextId": "..."}` : réponse finale
    validée (les champs `actions` et `contextId` restent optionnels selon le contexte).
  - `event: error` → `{"status": 502 | 503 | 504, "error": "..."}` : erreur survenue après
    l’ouverture du flux, sans exposer de détails internes du SDK.
- **Validation avant flux** : les erreurs de saisie (`400`), taille (`413`), type (`415`),
  mémoire expirée (`409`), limite de débit (`429`) ou indisponibilité immédiate (`502`/`503`/`504`)
  sont renvoyées avant l’envoi des en-têtes SSE sous forme de réponse HTTP JSON standard.
- **Mémoire multi-tours sans stockage Gemini** : comme `interaction.completed` ne renvoie pas
  `steps` en mode streaming, le client Gemini reconstruit l’ensemble des étapes (`thought` avec
  `signature`, `model_output`, `function_call` avec accumulation des `arguments_delta`) afin de
  conserver le fonctionnement exact de `store: false` et de la mémoire temporaire (30 minutes,
  20 échanges maximum).
- **Annulation & délais** : une coupure côté client ferme immédiatement le flux amont via
  `AbortSignal`. Le backend applique un délai maximal de 15 secondes ; le frontend applique un
  délai d’inactivité de 20 secondes réinitialisé à chaque bloc reçu.
- **Accessibilité** : pendant la réception progressive, la bulle de réponse porte
  `aria-busy="true"` afin d’éviter des annonces partielles répétées au lecteur d’écran ;
  en cas d’erreur en cours de flux, le texte partiel est effacé et l’erreur est annoncée via
  `role="alert"` avec le bouton « Réessayer ».
