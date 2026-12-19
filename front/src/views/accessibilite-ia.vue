<script setup>
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import ContrastSetting from '@/components/ContrastSetting.vue'
import ThemeSetting from '@/components/ThemeSetting.vue'

defineOptions({ name: 'AccessibiliteIAPage' })

const topics = [
  {
    question: 'Renforcer le contraste',
    pattern: /contraste|lisib|lire|distinguer|malvoyant/,
    answer: 'Le contraste élevé aide à distinguer le texte et les boutons. Vous pouvez le modifier ici.',
    setting: 'contrast',
  },
  {
    question: 'Changer de thème',
    pattern: /theme|sombre|clair|nuit|luminosite/,
    answer: 'Choisissez le thème clair ou sombre. Le changement s’applique à toute l’interface de Ginku.',
    setting: 'theme',
  },
]

const draft = ref('')
const exchanges = ref([])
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
  window.removeEventListener('resize', keepComposerVisible)
  window.visualViewport?.removeEventListener('resize', keepComposerVisible)
})

async function send(message) {
  const question = message.trim()
  if (!question) return
  const normalized = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const topic = topics.find(({ pattern }) => pattern.test(normalized))
  exchanges.value.push({
    question,
    topic,
    answer: topic?.answer ?? 'Je vous aide uniquement à adapter l’interface de Ginku. Je peux régler avec vous le contraste ou le thème.',
  })
  await nextTick()
  input.value?.focus({ preventScroll: true })
  input.value?.scrollIntoView({ block: 'center' })
}

function submit() {
  send(draft.value)
  draft.value = ''
}
</script>

<template>
  <div class="w-full">
    <header class="flex items-center gap-2 px-4 sm:px-6 pt-4 pb-3 border-b border-gray-200 dark:border-gray-800">
      <router-link to="/profil" aria-label="Retour à mon profil" class="grid place-items-center size-11 rounded-full">
        <span class="material-icons-round" aria-hidden="true">arrow_back</span>
      </router-link>
      <h1 class="text-xl sm:text-2xl font-semibold">Luma · Accessibilité IA</h1>
    </header>

    <div class="w-full max-w-2xl mx-auto px-4 sm:px-6 py-5 flex flex-col gap-5 flex-1">
      <div class="rounded-2xl rounded-tl-sm bg-surface-light dark:bg-surface-dark shadow-soft p-5">
        <h2 class="flex items-center gap-2 font-semibold">
          <span class="material-icons-round text-primary" aria-hidden="true">forum</span>
          Bonjour, je suis Luma !
        </h2>
        <p class="mt-2">Je suis votre assistante d’accessibilité. Je vous aide à choisir le thème et le contraste qui vous conviennent.</p>
        <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">Mes réponses sont prédéfinies. La conversation disparaît quand vous quittez cette page.</p>
      </div>

      <div role="log" aria-label="Conversation" class="space-y-5">
        <div v-for="({ question, answer, topic }, index) in exchanges" :key="index" class="space-y-3">
          <p class="ml-auto w-fit max-w-[90%] wrap-anywhere rounded-2xl rounded-br-sm bg-primary text-white px-4 py-3">
            <span class="sr-only">Vous : </span>{{ question }}
          </p>
          <div class="max-w-[95%] rounded-2xl rounded-bl-sm bg-surface-light dark:bg-surface-dark shadow-soft px-4 py-3">
            <p><span class="sr-only">Luma : </span>{{ answer }}</p>
          </div>
          <template v-if="index === exchanges.length - 1">
            <ContrastSetting v-if="topic?.setting === 'contrast'" />
            <ThemeSetting v-else-if="topic?.setting === 'theme'" />
          </template>
        </div>
      </div>

      <div class="mt-auto flex flex-wrap gap-2">
        <button v-for="topic in topics" :key="topic.question" type="button"
          class="min-h-11 rounded-full border border-gray-500 px-4 py-2 text-sm font-medium hover:bg-primary/10"
          @click="send(topic.question)">
          {{ topic.question }}
        </button>
      </div>
      <form ref="composer" @focusin="keepComposerVisible" @submit.prevent="submit">
        <label for="question" class="block mb-2 text-sm font-semibold">Votre message</label>
        <div class="flex gap-2">
          <input id="question" ref="question" v-model="draft" maxlength="500" autocomplete="off" enterkeyhint="send"
            placeholder="Posez une question…"
            class="flex-1 min-w-0 rounded-xl bg-surface-light dark:bg-surface-dark border border-gray-500 px-3 py-3" />
          <button type="submit" :disabled="!draft.trim()"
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
