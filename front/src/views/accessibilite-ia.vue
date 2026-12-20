<script setup>
import { nextTick, onMounted, onUnmounted, reactive, ref, useTemplateRef } from 'vue'
import { askLuma } from '@/services/api'
import { executeLumaActions } from '@/services/lumaActions'
import ContrastSetting from '@/components/ContrastSetting.vue'
import ThemeSetting from '@/components/ThemeSetting.vue'
import ColorSetting from '@/components/ColorSetting.vue'
import InterfaceSetting from '@/components/InterfaceSetting.vue'
import { currentColors, customColors, customStyle, isDark, scopedStyles } from '@/stores/theme'
import { isHighContrast } from '@/stores/accessibility'

defineOptions({ name: 'AccessibiliteIAPage' })

const topics = [
  {
    question: 'Renforcer le contraste',
    pattern: /contraste|lisib|lire|distinguer|malvoyant/,
    setting: 'contrast',
  },
  {
    question: 'Changer de thème',
    pattern: /theme|sombre|clair|nuit|luminosite/,
    setting: 'theme',
  },
  {
    question: 'Personnaliser les couleurs',
    pattern: /couleur|palette|fond|bouton|teinte/,
    setting: 'colors',
  },
  {
    question: 'Personnaliser la présentation',
    pattern: /taille|grand|petit|police|gras|soulign|arrondi|espac|interligne|presentation/,
    setting: 'style',
  },
]

const CONVERSATION_STORAGE_KEY = 'ginku-luma-conversation'
const CONVERSATION_TTL_MS = 30 * 60_000
const MAX_SAVED_EXCHANGES = 20

const controller = new AbortController()
const pending = ref(false)
const draft = ref('')
const exchanges = ref([])
const contextExpired = ref(false)
const conversationStatus = ref('')
// Le contexte mémoire est synchronisé avec localStorage pour conserver le suivi entre les navigations.
let contextId = null
let actionResults = []

function saveConversation() {
  if (typeof localStorage === 'undefined') return
  try {
    if (!exchanges.value.length) {
      localStorage.removeItem(CONVERSATION_STORAGE_KEY)
      return
    }
    const recent = exchanges.value.slice(-MAX_SAVED_EXCHANGES).map(({ question, settings, answer, error }) => ({
      question,
      settings: Array.isArray(settings) ? settings : [],
      answer: answer || '',
      error: error || '',
    }))
    localStorage.setItem(CONVERSATION_STORAGE_KEY, JSON.stringify({
      contextId,
      actionResults,
      savedAt: Date.now(),
      exchanges: recent,
    }))
  } catch {
    // Ignorer un stockage plein ou bloqué pour ne pas bloquer la conversation.
  }
}

function loadConversation() {
  if (typeof localStorage === 'undefined') return
  try {
    const raw = localStorage.getItem(CONVERSATION_STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.exchanges)) return
    const restored = parsed.exchanges
      .filter((item) => item && typeof item.question === 'string' && item.question.trim())
      .slice(-MAX_SAVED_EXCHANGES)
      .map((item) => reactive({
        question: item.question,
        settings: Array.isArray(item.settings) ? item.settings : [],
        answer: typeof item.answer === 'string' ? item.answer : '',
        error: typeof item.error === 'string' ? item.error : (!item.answer ? 'Réponse interrompue.' : ''),
        streaming: false,
      }))
    if (!restored.length) return
    exchanges.value = restored
    const expired = typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > CONVERSATION_TTL_MS
    contextId = !expired && typeof parsed.contextId === 'string' ? parsed.contextId : null
    actionResults = !expired && Array.isArray(parsed.actionResults) ? parsed.actionResults : []
  } catch {
    localStorage.removeItem(CONVERSATION_STORAGE_KEY)
  }
}

loadConversation()
const input = useTemplateRef('question')
const form = useTemplateRef('composer')
const logEnd = useTemplateRef('logEnd')

function preferredScrollBehavior() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
}

// Le clavier peut réduire uniquement la zone visible, sans redimensionner la page.
function keepComposerVisible() {
  const composer = form.value
  if (!composer?.contains(document.activeElement)) return
  const viewport = window.visualViewport
  const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
  const navTop = document.querySelector('.bottom-nav')?.getBoundingClientRect().top
  const bounds = composer.getBoundingClientRect()
  if (bounds.bottom + 8 > Math.min(bottom, navTop ?? bottom) || bounds.top < (viewport?.offsetTop ?? 0)) {
    composer.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
}

function scrollLatestIntoView() {
  logEnd.value?.scrollIntoView({ block: 'end', behavior: preferredScrollBehavior() })
}

onMounted(() => {
  window.addEventListener('resize', keepComposerVisible)
  window.visualViewport?.addEventListener('resize', keepComposerVisible)
})

onUnmounted(() => {
  controller.abort()
  window.removeEventListener('resize', keepComposerVisible)
  window.visualViewport?.removeEventListener('resize', keepComposerVisible)
})

function send(message) {
  const question = message.trim()
  if (!question || pending.value || contextExpired.value) return
  conversationStatus.value = ''
  const normalized = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  // Les réglages restent utilisables même si la génération échoue.
  const settings = topics.filter(({ pattern }) => pattern.test(normalized)).map(({ setting }) => setting)
  const exchange = reactive({ question, settings, answer: '', error: '', streaming: false })
  exchanges.value.push(exchange)
  saveConversation()
  requestAnswer(exchange)
}

function currentAppearance() {
  return {
    theme: isDark.value ? 'dark' : 'light',
    highContrast: isHighContrast.value,
    custom: customColors.value !== null,
    colors: currentColors.value,
    style: customStyle.value,
    ...(Object.keys(scopedStyles.value).length ? { scopedStyles: scopedStyles.value } : {}),
  }
}

async function requestAnswer(exchange) {
  if (pending.value || contextExpired.value) return
  pending.value = true
  exchange.streaming = true
  exchange.answer = ''
  exchange.error = ''
  conversationStatus.value = 'Luma prépare sa réponse…'
  input.value?.focus({ preventScroll: true })
  await nextTick()
  scrollLatestIntoView()
  keepComposerVisible()

  try {
    const { reply, actions, contextId: nextContext } = await askLuma(
      exchange.question, controller.signal, contextId, actionResults, currentAppearance(),
      {
        onDelta: (chunk) => {
          if (controller.signal.aborted) return
          exchange.answer += chunk
        },
      },
    )
    if (controller.signal.aborted) return
    const results = await executeLumaActions(actions)
    for (const action of actions) {
      const setting = action.name === 'set_theme' ? 'theme' : action.name === 'set_high_contrast' ? 'contrast' :
        ['set_theme_colors', 'reset_theme_colors'].includes(action.name) ? 'colors' : 'style'
      if (!exchange.settings.includes(setting)) exchange.settings.push(setting)
    }
    // On avance le contexte seulement après avoir obtenu le résultat des actions.
    // En cas d'erreur, un nouvel essai réutilise le même historique.
    contextId = nextContext
    const pendingResults = nextContext ? results.map(({ name, status, colors, visible, style, scopes }) =>
      colors ? { name, status, colors, visible } : style ? { name, status, style } : scopes ? { name, status, scopes } : { name, status }) : []
    actionResults = pendingResults
    exchange.answer = results.length ? results.map(({ message }) => message).join('\n') : reply

    // Si des actions ont été exécutées dans une conversation active, on renvoie
    // immédiatement les résultats réels à Gemini pour obtenir une réponse naturelle.
    if (nextContext && pendingResults.length) {
      let streamedReply = ''
      try {
        const followUp = await askLuma(
          null, controller.signal, nextContext, pendingResults, currentAppearance(),
          {
            onDelta: (chunk) => {
              if (controller.signal.aborted) return
              streamedReply += chunk
              exchange.answer = streamedReply
            },
          },
        )
        if (controller.signal.aborted) return
        contextId = followUp.contextId
        actionResults = []
        exchange.answer = followUp.reply
      } catch (followUpError) {
        if (controller.signal.aborted) return
        if (followUpError.status === 409) contextExpired.value = true
      }
    }

    conversationStatus.value = `Luma : ${exchange.answer}`
  } catch (error) {
    if (!controller.signal.aborted) {
      exchange.answer = ''
      conversationStatus.value = ''
      contextExpired.value = error.status === 409
      exchange.error = error.message
    }
  } finally {
    exchange.streaming = false
    pending.value = false
    saveConversation()
  }
  await nextTick()
  scrollLatestIntoView()
  keepComposerVisible()
}

function submit() {
  if (pending.value || contextExpired.value || !draft.value.trim()) return
  send(draft.value)
  draft.value = ''
}

async function resetConversation() {
  if (pending.value) return
  contextId = null
  actionResults = []
  contextExpired.value = false
  exchanges.value = []
  saveConversation()
  conversationStatus.value = 'Nouvelle conversation commencée.'
  await nextTick()
  input.value?.focus({ preventScroll: true })
  keepComposerVisible()
}
</script>

<template>
  <div data-ui-scope="luma" class="w-full flex flex-col flex-1 min-h-0">
    <header data-ui-scope="header" class="sticky top-0 z-40 flex flex-wrap items-center gap-2 px-3 sm:px-6 py-2.5 sm:py-3 bg-background-light/95 dark:bg-background-dark/95 backdrop-blur-md border-b border-gray-200 dark:border-gray-800">
      <router-link to="/profil" aria-label="Retour à mon profil" class="grid place-items-center shrink-0 size-11 rounded-full hover:bg-primary/10">
        <span class="material-icons-round" aria-hidden="true">arrow_back</span>
      </router-link>
      <h1 class="flex-1 min-w-[10rem] text-lg sm:text-2xl font-semibold leading-tight">Luma · Accessibilité IA (Béta)</h1>
      <button v-if="exchanges.length" type="button" :disabled="pending"
        class="shrink-0 min-h-11 rounded-xl border border-gray-500 px-3 text-xs sm:text-sm font-semibold disabled:cursor-wait disabled:opacity-50"
        @click="resetConversation">
        Nouvelle conversation
      </button>
    </header>

    <div class="w-full max-w-2xl mx-auto px-3 sm:px-6 pt-4 pb-6 flex flex-col gap-4 flex-1">
      <section v-if="!exchanges.length" aria-labelledby="luma-welcome-title"
        data-ui-target="card"
        class="rounded-2xl bg-surface-light dark:bg-surface-dark border border-gray-100 dark:border-gray-800 shadow-soft p-4 sm:p-5 space-y-3">
        <h2 id="luma-welcome-title" class="flex items-center gap-2 text-base sm:text-lg font-semibold">
          <span class="material-icons-round text-primary shrink-0" aria-hidden="true">forum</span>
          Bonjour, je suis Luma !
        </h2>
        <p class="text-sm sm:text-base leading-relaxed">
          Je vous aide à utiliser Ginku au clavier, avec un lecteur d’écran ou en adaptant le thème, les couleurs, la lisibilité et la présentation.
        </p>
        <details class="rounded-xl border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs sm:text-sm text-gray-600 dark:text-gray-300">
          <summary class="min-h-11 flex items-center cursor-pointer font-medium text-gray-800 dark:text-gray-200">
            Confidentialité et mémoire temporaire (30 min)
          </summary>
          <p class="pb-2 leading-relaxed">
            Luma se souvient de vos échanges récents. Vos messages et les résultats des réglages sont envoyés à Google Gemini. La mémoire serveur est temporaire (jusqu’à 30 minutes depuis la dernière réponse) et l’historique affiché reste enregistré sur cet appareil jusqu’à ce que vous démarriez une nouvelle conversation. Évitez les informations personnelles.
          </p>
        </details>
      </section>

      <p role="status" class="sr-only">{{ conversationStatus }}</p>

      <div role="log" aria-label="Conversation" class="space-y-4">
        <div v-for="(exchange, index) in exchanges" :key="index" class="space-y-2.5">
          <p class="ml-auto w-fit max-w-[85%] sm:max-w-[80%] wrap-anywhere rounded-2xl rounded-br-sm bg-primary text-white px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm sm:text-base leading-relaxed">
            <span class="sr-only">Vous : </span>{{ exchange.question }}
          </p>
          <div :aria-busy="exchange.streaming"
            data-ui-target="card"
            class="max-w-[92%] sm:max-w-[88%] rounded-2xl rounded-bl-sm bg-surface-light dark:bg-surface-dark border border-gray-100 dark:border-gray-800 shadow-soft px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm sm:text-base leading-relaxed">
            <p class="mb-1 text-xs font-semibold text-gray-600 dark:text-gray-300" aria-hidden="true">
              Luma<span v-if="exchange.streaming && exchange.answer"> · Rédaction en cours…</span>
            </p>
            <p v-if="exchange.answer" aria-live="off" class="whitespace-pre-wrap wrap-anywhere">
              <span class="sr-only">Luma : </span>{{ exchange.answer }}
            </p>
            <template v-else-if="exchange.error">
              <p role="alert">{{ exchange.error }}</p>
              <button v-if="index === exchanges.length - 1 && !contextExpired" type="button"
                class="mt-2.5 min-h-11 rounded-xl border border-gray-500 px-4 text-sm font-semibold"
                @click="requestAnswer(exchange)">
                Réessayer
              </button>
            </template>
            <p v-else aria-live="off" class="text-gray-600 dark:text-gray-300">Luma prépare sa réponse…</p>
          </div>
          <section v-if="index === exchanges.length - 1 && exchange.settings.length"
            aria-label="Réglages associés" class="space-y-2.5 pt-1">
            <ContrastSetting v-if="exchange.settings.includes('contrast')" />
            <ThemeSetting v-if="exchange.settings.includes('theme')" />
            <ColorSetting v-if="exchange.settings.includes('colors')" />
            <InterfaceSetting v-if="exchange.settings.includes('style')" />
          </section>
        </div>
        <div ref="logEnd" aria-hidden="true" />
      </div>
    </div>

    <div class="luma-dock sticky z-30 mt-auto border-t border-gray-200 dark:border-gray-800 bg-background-light/95 dark:bg-background-dark/95 backdrop-blur-md">
      <div class="w-full max-w-2xl mx-auto px-3 sm:px-6 py-2.5 sm:py-3 space-y-2.5">
        <div v-if="!exchanges.length" class="flex gap-2 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap" aria-label="Suggestions rapides">
          <button v-for="topic in topics" :key="topic.question" type="button"
            :disabled="pending || contextExpired"
            class="shrink-0 min-h-11 rounded-full border border-gray-500 disabled:cursor-not-allowed px-3.5 py-2 text-xs sm:text-sm font-medium hover:bg-primary/10"
            @click="send(topic.question)">
            {{ topic.question }}
          </button>
        </div>

        <form ref="composer" @focusin="keepComposerVisible" @submit.prevent="submit">
          <label for="question" class="block mb-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300">Votre message</label>
          <p v-if="contextExpired" class="mb-2 text-xs text-gray-600 dark:text-gray-300">
            Mémoire expirée : démarrez une nouvelle conversation en haut de l’écran.
          </p>
          <div class="flex items-center gap-2">
            <input id="question" ref="question" v-model="draft" maxlength="1000" autocomplete="off" enterkeyhint="send"
              placeholder="Posez une question…"
              class="flex-1 min-w-0 min-h-11 rounded-full sm:rounded-xl bg-surface-light dark:bg-surface-dark border border-gray-500 px-4 sm:px-3 py-2.5 text-base" />
            <button type="submit" aria-label="Envoyer" :disabled="pending || contextExpired || !draft.trim()"
              class="shrink-0 min-w-11 min-h-11 size-11 sm:size-auto sm:px-4 rounded-full sm:rounded-xl bg-primary font-semibold text-white flex items-center justify-center cursor-pointer disabled:bg-gray-600 disabled:cursor-not-allowed">
              <span class="material-icons-round text-xl sm:hidden" aria-hidden="true">send</span>
              <span class="hidden sm:inline">Envoyer</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.luma-dock {
  bottom: calc(var(--bottom-nav-base-height) + env(safe-area-inset-bottom));
}
:focus-visible {
  outline: 3px solid currentColor;
  outline-offset: 3px;
}
button[type="submit"]:focus-visible {
  outline-color: var(--color-primary);
}
</style>
