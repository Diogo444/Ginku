<script setup>
import { computed, ref, watch } from 'vue'
import { currentColors, customColors, resetCustomColors, setCustomColors } from '@/stores/theme'
import { isHighContrast } from '@/stores/accessibility'
import { colorLabels, isHexColor } from '@/utils/colorPalette'

const draft = ref({})
const pending = ref(false)
const status = ref('')
const error = ref('')
watch(currentColors, (colors) => { draft.value = { ...colors } }, { immediate: true })

const changes = computed(() => Object.fromEntries(
  Object.entries(draft.value).filter(([role, color]) => color.toUpperCase() !== currentColors.value[role]),
))

async function apply() {
  if (pending.value || !Object.keys(changes.value).length) return
  pending.value = true
  status.value = ''
  error.value = ''
  try {
    const { saved, adjustments } = await setCustomColors(changes.value)
    if (!saved) error.value = 'Les couleurs sont appliquées, mais leur sauvegarde a échoué.'
    status.value = adjustments.length
      ? 'Couleurs ajustées pour la lisibilité : ' + adjustments.map((role) => colorLabels[role]).join(', ') + '.'
      : 'Couleurs personnalisées.'
  } catch {
    error.value = 'Saisissez des couleurs valides au format #RRGGBB.'
  } finally {
    pending.value = false
  }
}

async function reset() {
  if (pending.value) return
  pending.value = true
  status.value = ''
  error.value = ''
  try {
    if (await resetCustomColors()) status.value = 'Couleurs d’origine rétablies.'
    else error.value = 'La sauvegarde des couleurs d’origine a échoué.'
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <details class="rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800">
    <summary class="min-h-11 cursor-pointer rounded-lg font-semibold text-sm text-gray-900 dark:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      Couleurs personnalisées
      <span class="ml-1 font-normal text-xs text-gray-600 dark:text-gray-300">{{ customColors ? 'Personnalisé' : 'Couleurs d’origine' }}</span>
    </summary>
    <p v-if="isHighContrast" class="mb-3 text-sm text-gray-600 dark:text-gray-300">
      Le contraste élevé est actif. Les couleurs personnalisées seront visibles lorsqu’il sera désactivé.
    </p>
    <form class="space-y-3" @submit.prevent="apply">
      <div v-for="(label, role) in colorLabels" :key="role" class="flex flex-wrap items-center gap-2 min-h-11">
        <label class="flex flex-1 items-center justify-between gap-2 min-w-0 text-sm font-medium">
          {{ label }}
          <input v-model="draft[role]" type="text" maxlength="7" pattern="#[0-9a-fA-F]{6}" required
            autocomplete="off" spellcheck="false"
            class="w-24 min-h-11 rounded-lg border border-gray-500 bg-white dark:bg-gray-800 px-2 font-mono text-sm focus-visible:outline-2 focus-visible:outline-primary" />
        </label>
        <input type="color" :aria-label="'Choisir la couleur : ' + label"
          :value="isHexColor(draft[role]) ? draft[role] : currentColors[role]"
          class="size-11 cursor-pointer rounded-lg border border-gray-500"
          @input="draft[role] = $event.target.value" />
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="submit" :disabled="pending || !Object.keys(changes).length"
          class="min-h-11 rounded-xl bg-primary px-4 font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Appliquer les couleurs
        </button>
        <button v-if="customColors" type="button" :disabled="pending"
          class="min-h-11 rounded-xl border border-gray-500 px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          @click="reset">Rétablir les couleurs d’origine</button>
      </div>
    </form>
    <p v-if="error" role="alert" class="mt-3 text-sm text-red-700 dark:text-red-300">{{ error }}</p>
    <p role="status" class="mt-3 text-sm text-gray-600 dark:text-gray-300">{{ pending ? 'Enregistrement des couleurs…' : status }}</p>
  </details>
</template>
