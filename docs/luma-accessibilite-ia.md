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
- **Accessibilité (lecteur d’écran et streaming)** :
  - Dans `role="log"`, les paragraphes d’attente et de réponse de Luma portent `aria-live="off"`
    et la bulle porte `aria-busy="true"` pendant la réception SSE afin d’éviter toute lecture
    morceau par morceau sur TalkBack, VoiceOver ou NVDA tout en gardant le texte consultable
    manuellement dans l’historique.
  - Une région `role="status"` dédiée (`conversationStatus`) annonce de manière fiable le
    démarrage (*« Luma prépare sa réponse… »*), puis la réponse complète une seule fois en
    fin de flux (*« Luma : … »*).
  - En cas d’erreur en cours de flux, le texte partiel et le statut sont effacés et l’erreur
    est annoncée immédiatement via `role="alert"` avec le bouton « Réessayer ».

## Interface mobile et petits écrans

L’écran [accessibilite-ia.vue](../front/src/views/accessibilite-ia.vue) est organisé pour
rester lisible et utilisable d’une main sur smartphone et très petits écrans (dès `320 px`
de large ou hauteur réduite avec clavier virtuel ouvert) :

- **En-tête collant (`sticky top-0`)** : garde en permanence le bouton « Retour à mon profil »,
  le titre de la page et, dès qu’une conversation est ouverte, l’action « Nouvelle conversation »
  sans avoir à remonter en haut du fil. Le retour à la ligne souple (`flex-wrap`) évite tout
  débordement horizontal même lorsque la taille des titres ou des boutons est agrandie.
- **Accueil compact et confidentialité repliable** : avant le premier message, la carte
  d’accueil présente Luma brièvement et place les détails de confidentialité et de mémoire
  temporaire (30 minutes) dans un bloc `<details>` accessible. Dès le premier échange, la
  carte d’accueil s’efface pour laisser toute la hauteur au fil de discussion.
- **Fil de discussion lisible** : bulles proportionnées pour petit écran, identification claire
  de Luma avec indication textuelle « Rédaction en cours… » pendant le streaming (ne reposant
  ni sur la couleur ni sur une animation), défilement automatique vers le dernier échange en
  respectant `prefers-reduced-motion`, et regroupement des widgets de réglage dans une section
  dédiée « Réglages associés ».
- **Barre de saisie épinglée au-dessus de la navigation basse** : le dock de saisie reste
  accessible en bas de la zone visible en suivant dynamiquement `--bottom-nav-base-height` et
  `env(safe-area-inset-bottom)` (y compris lorsque les icônes ou le texte de la barre de
  navigation sont agrandis). Le champ conserve une taille minimale de `16 px` (`text-base`)
  pour éviter le zoom automatique mobile, des zones tactiles d’au moins `44 px` et une
  compatibilité complète avec le thème sombre, le thème personnalisé et le contraste élevé.
  Sur mobile (`< 640 px`), le bouton d’envoi prend la forme d’une bulle circulaire (`44 × 44 px`,
  icône `send` avec `aria-label="Envoyer"`) en fin de ligne afin de laisser un maximum de
  largeur au champ de saisie, tout en retrouvant son libellé textuel *« Envoyer »* à partir de
  `640 px` (`sm:`).
- **Suggestions rapides masquées dès le premier message** : les boutons de suggestions
  thématiques (*Renforcer le contraste*, *Changer de thème*, *Personnaliser les couleurs*,
  *Personnaliser la présentation*) ne s’affichent que tant qu’aucun message n’a été envoyé
  (`!exchanges.length`). Dès le premier envoi, ils sont retirés pour libérer la hauteur utile
  du fil de discussion et déplacer le focus dans le champ de saisie ; ils réapparaissent lors
  du clic sur « Nouvelle conversation ».

