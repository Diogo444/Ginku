<script setup>
import { nextTick, onMounted, onUnmounted, reactive, ref, useTemplateRef } from 'vue'
import { askLuma } from '@/services/api'
import { executeLumaActions } from '@/services/lumaActions'
import ContrastSetting from '@/components/ContrastSetting.vue'
import ThemeSetting from '@/components/ThemeSetting.vue'
import ColorSetting from '@/components/ColorSetting.vue'
import InterfaceSetting from '@/components/InterfaceSetting.vue'
import { currentColors, customColors, customStyle, isDark } from '@/stores/theme'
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

const controller = new AbortController()
const pending = ref(false)
const draft = ref('')
const exchanges = ref([])
const contextExpired = ref(false)
const conversationStatus = ref('')
// Le contexte appartient à cette instance de la page, comme les messages affichés.
let contextId = null
let actionResults = []
const input = useTemplateRef('question')

const form = useTemplateRef('composer')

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
  requestAnswer(exchange)
}

async function requestAnswer(exchange) {
  if (pending.value || contextExpired.value) return
  pending.value = true
  exchange.streaming = true
  exchange.answer = ''
  exchange.error = ''
  input.value?.focus({ preventScroll: true })
  await nextTick()
  keepComposerVisible()

  try {
    const { reply, actions, contextId: nextContext } = await askLuma(
      exchange.question, controller.signal, contextId, actionResults, {
        theme: isDark.value ? 'dark' : 'light',
        highContrast: isHighContrast.value,
        custom: customColors.value !== null,
        colors: currentColors.value,
        style: customStyle.value,
      },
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
    actionResults = nextContext ? results.map(({ name, status, colors, visible, style }) =>
      colors ? { name, status, colors, visible } : style ? { name, status, style } : { name, status }) : []
    exchange.answer = results.length ? results.map(({ message }) => message).join('\n') : reply
  } catch (error) {
    if (!controller.signal.aborted) {
      exchange.answer = ''
      contextExpired.value = error.status === 409
      exchange.error = error.message
    }
  } finally {
    exchange.streaming = false
    pending.value = false
  }
  await nextTick()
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
  conversationStatus.value = 'Nouvelle conversation commencée.'
  await nextTick()
  input.value?.focus({ preventScroll: true })
  keepComposerVisible()
}
</script>

<template>
  <div class="w-full">
    <header class="flex items-center gap-2 px-4 sm:px-6 pt-4 pb-3 border-b border-gray-200 dark:border-gray-800">
      <router-link to="/profil" aria-label="Retour à mon profil" class="grid place-items-center size-11 rounded-full">
        <span class="material-icons-round" aria-hidden="true">arrow_back</span>
      </router-link>
      <h1 class="text-xl sm:text-2xl font-semibold">Luma · Accessibilité IA (Béta)</h1>
    </header>

    <div class="w-full max-w-2xl mx-auto px-4 sm:px-6 py-5 flex flex-col gap-5 flex-1">
      <div class="rounded-2xl rounded-tl-sm bg-surface-light dark:bg-surface-dark shadow-soft p-5">
        <h2 class="flex items-center gap-2 font-semibold">
          <span class="material-icons-round text-primary" aria-hidden="true">forum</span>
          Bonjour, je suis Luma !
        </h2>
        <p class="mt-2">Je vous aide à utiliser Ginku au clavier, avec un lecteur d’écran ou en adaptant le thème, les couleurs, la lisibilité et la présentation.</p>
        <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">Luma se souvient de vos échanges récents. Vos messages et les résultats des réglages sont envoyés à Google Gemini. La mémoire est temporaire (jusqu’à 30 minutes depuis la dernière réponse) et l’historique affiché disparaît quand vous quittez cette page. Évitez les informations personnelles.</p>
        <button v-if="exchanges.length" type="button" :disabled="pending"
          class="mt-3 min-h-11 rounded-xl border border-gray-500 px-4 font-semibold disabled:cursor-wait disabled:opacity-50"
          @click="resetConversation">
          Nouvelle conversation
        </button>
      </div>
      <p role="status" class="sr-only">{{ conversationStatus }}</p>

      <div role="log" aria-label="Conversation" class="space-y-5">
        <div v-for="(exchange, index) in exchanges" :key="index" class="space-y-3">
          <p class="ml-auto w-fit max-w-[90%] wrap-anywhere rounded-2xl rounded-br-sm bg-primary text-white px-4 py-3">
            <span class="sr-only">Vous : </span>{{ exchange.question }}
          </p>
          <div :aria-busy="exchange.streaming" class="max-w-[95%] rounded-2xl rounded-bl-sm bg-surface-light dark:bg-surface-dark shadow-soft px-4 py-3">
            <p v-if="exchange.answer" class="whitespace-pre-wrap wrap-anywhere"><span class="sr-only">Luma : </span>{{ exchange.answer }}</p>
            <template v-else-if="exchange.error">
              <p role="alert">{{ exchange.error }}</p>
              <button v-if="index === exchanges.length - 1 && !contextExpired" type="button"
                class="mt-2 min-h-11 rounded-xl border border-gray-500 px-4 font-semibold"
                @click="requestAnswer(exchange)">
                Réessayer
              </button>
            </template>
            <p v-else>Luma prépare sa réponse…</p>
          </div>
          <template v-if="index === exchanges.length - 1">
            <ContrastSetting v-if="exchange.settings.includes('contrast')" />
            <ThemeSetting v-if="exchange.settings.includes('theme')" />
            <ColorSetting v-if="exchange.settings.includes('colors')" />
            <InterfaceSetting v-if="exchange.settings.includes('style')" />
          </template>
        </div>
      </div>

      <div class="mt-auto flex flex-wrap gap-2">
        <button v-for="topic in topics" :key="topic.question" type="button"
          :disabled="pending || contextExpired" class="min-h-11 rounded-full border border-gray-500 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium hover:bg-primary/10"
          @click="send(topic.question)">
          {{ topic.question }}
        </button>
      </div>
      <form ref="composer" @focusin="keepComposerVisible" @submit.prevent="submit">
        <label for="question" class="block mb-2 text-sm font-semibold">Votre message</label>
        <div class="flex gap-2">
          <input id="question" ref="question" v-model="draft" maxlength="1000" autocomplete="off" enterkeyhint="send"
            placeholder="Posez une question…"
            class="flex-1 min-w-0 rounded-xl bg-surface-light dark:bg-surface-dark border border-gray-500 px-3 py-3" />
          <button type="submit" :disabled="pending || contextExpired || !draft.trim()"
            class="shrink-0 min-h-12 rounded-xl bg-primary px-4 font-semibold text-white cursor-pointer disabled:bg-gray-600 disabled:cursor-not-allowed">
            Envoyer
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
:focus-visible {
  outline: 3px solid currentColor;
  outline-offset: 3px;
}
button[type="submit"]:focus-visible {
  outline-color: var(--color-primary);
}
</style>
