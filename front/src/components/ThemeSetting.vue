<script setup>
import { ref } from 'vue'
import { customColors, isDark, setTheme } from '@/stores/theme'

const error = ref('')
async function changeTheme(theme) {
  error.value = ''
  const saved = await setTheme(theme)
  error.value = saved ? '' : 'Le thème est appliqué, mais sa sauvegarde a échoué.'
}
</script>

<template>
  <div class="rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800">
    <div class="flex items-center gap-3">
      <span class="w-11 h-11 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center" aria-hidden="true">
        <span class="material-icons-round text-xl">palette</span>
      </span>
      <label for="profile-theme" class="flex-1 min-w-0 font-semibold text-sm text-gray-900 dark:text-white">Thème</label>
      <select
        id="profile-theme"
        :value="customColors ? 'custom' : isDark ? 'dark' : 'light'"
        class="w-40 max-w-[55%] shrink-0 min-h-11 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-base text-gray-900 dark:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        @change="changeTheme($event.target.value)"
      >
        <option value="light">Clair</option>
        <option value="dark">Sombre</option>
        <option v-if="customColors" value="custom">Personnalisé</option>
      </select>
    </div>
    <p v-if="error" role="alert" class="mt-3 text-sm text-red-700 dark:text-red-300">{{ error }}</p>
  </div>
</template>
