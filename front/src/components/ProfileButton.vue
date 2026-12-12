<script setup>
defineOptions({ name: 'ProfileButton' })
</script>

<template>
  <router-link
    :to="{ name: 'profil' }"
    aria-label="Ouvrir mon profil"
    title="Mon profil"
    class="w-11 h-11 shrink-0 rounded-full bg-white dark:bg-surface-dark shadow-sm flex items-center justify-center text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 border border-gray-100 dark:border-gray-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
  >
    <svg
      width="24" height="24" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"
      aria-hidden="true" focusable="false"
    >
      <circle cx="12" cy="8" r="3" />
      <path d="M5 20v-1c0-3 3.5-5 7-5s7 2 7 5v1Z" />
    </svg>
  </router-link>
</template>
