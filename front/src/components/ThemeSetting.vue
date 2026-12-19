<script setup>
import { isDark, setTheme } from '@/stores/theme'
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
        :value="isDark ? 'dark' : 'light'"
        class="w-28 shrink-0 min-h-11 rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-base text-gray-900 dark:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        @change="setTheme($event.target.value)"
      >
        <option value="light">Clair</option>
        <option value="dark">Sombre</option>
      </select>
    </div>
  </div>
</template>
