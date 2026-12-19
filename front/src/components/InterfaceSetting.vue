<script setup>
import { computed, ref, watch } from 'vue'
import { currentStyle, customStyle, resetInterfaceStyle, setInterfaceStyle } from '@/stores/theme'
import { styleFields } from '@/utils/interfaceStyle'

const draft = ref({})
const pending = ref(false)
const status = ref('')
const error = ref('')
const fontLabels = { inter: 'Inter', system: 'Police système', serif: 'Avec empattements', monospace: 'Chasse fixe' }
watch(currentStyle, (style) => { draft.value = { ...style } }, { immediate: true })
const changes = computed(() => Object.fromEntries(Object.entries(draft.value).filter(([role, value]) => value !== currentStyle.value[role])))

async function apply() {
  if (pending.value || !Object.keys(changes.value).length) return
  pending.value = true
  error.value = ''
  status.value = ''
  try {
    const saved = await setInterfaceStyle(changes.value)
    if (saved) status.value = 'Présentation personnalisée.'
    else error.value = 'La présentation est appliquée, mais sa sauvegarde a échoué.'
  } catch {
    error.value = 'Vérifiez les valeurs des réglages.'
  } finally { pending.value = false }
}

async function reset() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  status.value = ''
  try {
    if (await resetInterfaceStyle()) status.value = 'Présentation d’origine rétablie.'
    else error.value = 'La sauvegarde de la présentation d’origine a échoué.'
  } finally { pending.value = false }
}
</script>

<template>
  <details class="rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800">
    <summary class="min-h-11 cursor-pointer rounded-lg font-semibold text-sm text-gray-900 dark:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      Présentation personnalisée
      <span class="ml-1 font-normal text-xs text-gray-600 dark:text-gray-300">{{ Object.keys(customStyle).length ? 'Personnalisée' : 'D’origine' }}</span>
    </summary>
    <form class="space-y-3" @submit.prevent="apply">
      <label v-for="(field, role) in styleFields" :key="role" class="flex flex-wrap items-center justify-between gap-2 min-h-11 text-sm font-medium">
        <span class="flex-1 min-w-0">{{ field.label }}</span>
        <select v-if="field.options" v-model="draft[role]"
          class="w-36 max-w-full min-h-11 rounded-lg border border-gray-500 bg-white dark:bg-gray-800 px-2 focus-visible:outline-2 focus-visible:outline-primary">
          <option v-for="option in field.options" :key="option" :value="option">{{ fontLabels[option] ?? option }}</option>
        </select>
        <input v-else-if="typeof field.default === 'boolean'" v-model="draft[role]" type="checkbox" class="size-11 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary" />
        <input v-else v-model.number="draft[role]" type="number" :min="field.min" :max="field.max" :step="field.step ?? 1" required
          class="w-24 max-w-full min-h-11 rounded-lg border border-gray-500 bg-white dark:bg-gray-800 px-2 focus-visible:outline-2 focus-visible:outline-primary" />
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="submit" :disabled="pending || !Object.keys(changes).length" class="min-h-11 rounded-xl bg-primary px-4 font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Appliquer la présentation</button>
        <button v-if="Object.keys(customStyle).length" type="button" :disabled="pending" class="min-h-11 rounded-xl border border-gray-500 px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" @click="reset">Rétablir la présentation d’origine</button>
      </div>
    </form>
    <p v-if="error" role="alert" class="mt-3 text-sm text-red-700 dark:text-red-300">{{ error }}</p>
    <p role="status" class="mt-3 text-sm text-gray-600 dark:text-gray-300">{{ pending ? 'Enregistrement de la présentation…' : status }}</p>
  </details>
</template>
