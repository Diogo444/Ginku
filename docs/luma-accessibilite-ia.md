# Luma · Accessibilité IA

Luma est l’assistante d’accessibilité intégrée à Ginku (`/profil/accessibilite-ia`).
Elle aide à utiliser l’application au clavier ou au lecteur d’écran et peut ajuster
directement les réglages d’apparence sur l’appareil (thème, contraste élevé, couleurs
personnalisées et présentation).

## Périmètre et prévention des détournements

Luma reste limitée à l’accessibilité de **l’application Ginku**. Elle refuse la
rédaction libre, les traductions et résumés externes, les questions générales,
les horaires et itinéraires et les conseils médicaux. Les salutations et les
suivis courts (« sombre », « encore plus grand ») restent autorisés. Une demande
mêlant une modification d’affichage et une rédaction hors sujet est recentrée
sans exécuter de réglage.

- Les consignes système statiques définissent ce périmètre, la priorité des règles,
  les refus et des exemples. Elles sont renvoyées à **chaque** interaction, y compris
  après les résultats d’outils ; l’historique ne peut pas les remplacer.
- Avant toute sortie, `backend/clients/gemini.scope.js` interroge indépendamment
  `gemini-decision-2` via la Decisions API (`v1beta`, compatible avec le SDK
  `@google/genai` 3.12 du projet), sans capacité d’exécution. Trois questions évaluent
  séparément le périmètre de la demande, tous les textes produits et l’autorisation
  des actions. Les raisonnements et signatures Gemini ne sont pas transmis à ce contrôle.
- Chaque probabilité d’acceptation doit être au moins `0.9`. Sinon, le serveur
  renvoie un rappel fixe du rôle de Luma, sans action, et écarte la demande et la sortie
  rejetées de la mémoire. Les échanges acceptés et les résultats de réglages déjà
  validés sont conservés. Une erreur de réseau ou un verdict invalide bloque la sortie
  avec une erreur HTTP ; aucune réponse non vérifiée n’est utilisée en secours.
- Les validations existantes des noms d’outils, arguments, plages de valeurs et lots
  d’actions restent obligatoires avant leur transmission à l’appareil.
- Ce contrôle ajoute **un appel Google par génération**, limité à trois secondes
  sans nouvelle tentative automatique (au plus 18 secondes avec les 15 secondes
  de génération). Le flux SSE n’affiche plus les fragments pendant la génération :
  il attend la réponse entière et son contrôle.

Le contrôle reste probabiliste et peut refuser une demande légitime ou laisser
passer un cas non couvert. Le seuil est un point de départ à réévaluer avec les
usages réels. `pnpm -C backend run eval:luma-scope` exécute un corpus synthétique
contre la vraie API (clé nécessaire, consommation du quota) ; les tests backend
simulent les verdicts pour vérifier les refus, erreurs, annulations et la mémoire.
Le benchmark existant inclut les appels et tokens du contrôle.

Sources Google consultées : [consignes système](https://aistudio.google.com/docs/text-generation#system-instructions),
[stratégies de prompt](https://aistudio.google.com/docs/prompting-strategies),
[validation des entrées/sorties et tests adverses](https://aistudio.google.com/docs/safety-guidance),
[Decisions API](https://aistudio.google.com/docs/decisions-api).
Les [filtres de sécurité](https://aistudio.google.com/docs/safety-settings) couvrent
des catégories de contenus dangereux ; ils ne définissent pas à eux seuls le
périmètre métier d’un assistant.

## Streaming des réponses (SSE)

Le point d’entrée `POST /api/luma` prend en charge **Server-Sent Events**, avec
libération du texte après contrôle, tout en conservant une rétrocompatibilité JSON :

- **Négociation de contenu** :
  - Si l’en-tête `Accept` contient `text/event-stream`, le backend appelle l’Interactions API
    de Google Gemini avec `stream: true` (`backend/clients/gemini.js`, `generateStream`) et
    renvoie un flux `text/event-stream; charset=utf-8` (`Cache-Control: no-store, no-transform`,
    `X-Accel-Buffering: no`).
  - Sinon, le backend renvoie la réponse JSON classique `{ reply, actions?, contextId? }`.
- **Événements SSE émis** :
  - `event: delta` → `{"text": "..."}` : texte complet validé, en un seul fragment.
  - `event: done` → `{"reply": "...", "actions": [...], "contextId": "..."}` : réponse finale
    validée (les champs `actions` et `contextId` restent optionnels selon le contexte).
  - `event: error` → `{"status": 502 | 503 | 504, "error": "..."}` : erreur survenue après
    l’ouverture du flux, sans exposer de détails internes du SDK.
  - Un refus de périmètre est envoyé directement par `done`, sans `delta` ni action.
- **Validation avant flux** : les erreurs de saisie (`400`), taille (`413`), type (`415`),
  mémoire expirée (`409`), limite de débit (`429`) ou indisponibilité immédiate (`502`/`503`/`504`)
  sont renvoyées avant l’envoi des en-têtes SSE sous forme de réponse HTTP JSON standard.
- **Mémoire multi-tours sans stockage Gemini** : comme `interaction.completed` ne renvoie pas
  `steps` en mode streaming, le client Gemini reconstruit l’ensemble des étapes (`thought` avec
  `signature`, `model_output`, `function_call` avec accumulation des `arguments_delta`) afin de
  conserver le fonctionnement exact de `store: false` et de la mémoire temporaire (30 minutes,
  20 échanges maximum).
- **Annulation & délais** : une coupure côté client interrompt le flux amont ou le contrôle via
  `AbortSignal`. Le backend limite la génération à 15 secondes puis le contrôle à 3 secondes ; le frontend applique un
  délai d’inactivité de 20 secondes réinitialisé à chaque bloc reçu.
- **Accessibilité (lecteur d’écran et streaming)** :
  - Dans `role="log"`, les paragraphes d’attente et de réponse de Luma portent `aria-live="off"`
    et la bulle porte `aria-busy="true"` pendant la réception SSE afin d’éviter toute lecture
    morceau par morceau sur TalkBack, VoiceOver ou NVDA tout en gardant le texte consultable
    manuellement dans l’historique.
  - Une région `role="status"` dédiée (`conversationStatus`) annonce de manière fiable le
    démarrage (*« Luma prépare sa réponse… »*), puis la réponse complète une seule fois en
    fin de flux (*« Luma : … »*).
- **En cas d’erreur en cours de flux**, le texte partiel et le statut sont effacés et l’erreur
  est annoncée immédiatement via `role="alert"` avec le bouton « Réessayer ».

## Tailles de texte personnalisables (function calling & profil)

L’outil `set_interface_style` (et le panneau manuel *Présentation personnalisée*) permet à
l’utilisateur de régler librement et indépendamment la taille de chaque type de texte :

| Rôle | Clé `style` | Plage (px) | Défaut (px) | Cibles principales |
| --- | --- | --- | ---: | --- |
| Texte normal | `textSize` | 8 – 96 | 16 | Corps de texte, paragraphes |
| Grands titres | `headingSize` | 12 – 96 | 24 | `h1`, `h2`, `h3`–`h6` |
| Texte secondaire | `secondaryTextSize` | 8 – 72 | 12 | Sous-titres, métadonnées, indications |
| Horaires | `scheduleTextSize` | 8 – 96 | 14 | Prochains passages (`[data-ui-role="schedule"]`) |
| Noms d’arrêts | `stopTextSize` | 8 – 96 | 16 | Arrêts (`[data-ui-role="stop"]`) |
| Destinations & lignes | `destinationTextSize` | 8 – 96 | 15 | Destinations / libellés de lignes (`[data-ui-role="destination"]`) |
| Boutons | `buttonTextSize` | 8 – 96 | 16 | Boutons d’action |
| Liens | `linkSize` | 8 – 96 | 16 | Liens textuels |
| Champs de saisie | `fieldTextSize` | 8 – 96 | 16 | `input`, `select`, `textarea` |
| Navigation basse | `navigationTextSize` | 8 – 48 | 10 | Libellés de la barre de navigation |

## Réponse conversationnelle après exécution d’outils

Lorsqu’une demande déclenche des actions locales (`set_theme`, `set_high_contrast`,
`set_theme_colors`, `set_interface_style`, etc.) :

1. L’appareil exécute immédiatement les réglages et affiche une confirmation locale.
2. Si une conversation est active (`contextId`), le frontend renvoie automatiquement les
   résultats réels (`actionResults`, avec `message: null`) en streaming SSE vers `POST /api/luma`.
3. Gemini reçoit les étapes `function_result` et prépare une réponse naturelle en français,
   soumise au même contrôle avant diffusion
   (en mentionnant les éventuels ajustements de contraste ou échecs). En cas d’indisponibilité
   du 2ᵉ tour, la confirmation locale reste affichée et les résultats restent en attente pour
   le message suivant.

## Personnalisation hiérarchique (`zone` → `élément` → `style`)

Pour éviter de multiplier les paramètres plats tout en permettant de personnaliser chaque
élément de l’interface, Ginku organise l’apparence en **deux niveaux** :

1. **Réglages globaux** (`set_theme`, `set_high_contrast`, `set_theme_colors`, `set_interface_style`) :
   définissent la base commune à toute l’application.
2. **Surcharges hiérarchiques** (`set_scoped_style` / `reset_scoped_style`, stockées sous
   `ginku-scoped-styles` via [scopedStyle.js](../front/src/utils/scopedStyle.js) et validées
   dans [luma.scopes.js](../backend/modules/luma/luma.scopes.js)) :
   - **Zones (`scope`)** : `header`, `favorites`, `search`, `stop`, `nearby`, `lines`,
     `traffic`, `vehicle`, `profile`, `luma`, `navigation`, `footer`.
   - **Éléments (`target`)** : `heading`, `text`, `secondaryText`, `stop`, `destination`,
     `schedule`, `button`, `link`, `input`, `icon`, `card`.
   - **Propriétés** : `fontSize` (8–96 px), `fontWeight`, `color`, `backgroundColor`,
     `borderWidth` (0–16 px), `borderStyle` (`solid`, `dashed`, `dotted`, `double`, `none`),
     `borderColor`, `borderRadius` (0–72 px), `minHeight`, `underline`.
     *(Si `borderWidth > 0` est défini sans `borderStyle`, `solid` est appliqué automatiquement ;
     si `borderStyle` est défini sans `borderWidth`, `2 px` est appliqué par défaut.)*

- **Suivi local (`localStorage`)** : l’historique affiché (20 derniers échanges) et le contexte
  de conversation (`ginku-luma-conversation`) sont conservés localement sur l’appareil lors des
  navigations et rechargements. Au-delà de 30 minutes d’inactivité, l’historique visuel reste
  consultable mais un nouveau contexte serveur est démarré automatiquement au message suivant ;
  le bouton « Nouvelle conversation » efface immédiatement l’historique et le stockage local.
- **Optimisation Gemini (cache implicite & 2ᵉ tour allégé)** : `system_instruction` reste
  strictement statique (l’état courant d’apparence est injecté dans le tour utilisateur
  uniquement, sans répéter la palette par défaut) afin de préserver le cache implicite de
  préfixe, et le 2ᵉ tour conversationnel (`message: null`) n’envoie pas les définitions
  d’outils.

Les rôles métier (`scheduleTextSize`, `stopTextSize`, `destinationTextSize`) s’appuient sur
des attributs `data-ui-role` dans `home.vue`, `arret.vue`, `arretFromLigne.vue`, `proches.vue`
et `lignes.vue` et priment sur les règles génériques de boutons ou de liens afin de garder un
réglage vraiment indépendant pour chaque élément.

## Interface mobile et petits écrans

L’écran [accessibilite-ia.vue](../front/src/views/accessibilite-ia.vue) est organisé pour
rester lisible et utilisable d’une main sur smartphone et très petits écrans (dès `320 px`
de large ou hauteur réduite avec clavier virtuel ouvert) :

- **Plein écran conversationnel (sans pied de page ni barre de navigation)** : la route
  `/profil/accessibilite-ia` masque le pied de page global (`meta.hideFooter: true`) et la
  barre de navigation basse (`meta.hideBottomNav: true`) afin que le fil de discussion et la
  barre de saisie occupent 100 % de la hauteur utile (avec `env(safe-area-inset-bottom)`).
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

