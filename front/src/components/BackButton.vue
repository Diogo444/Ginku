<script setup>
import { useRouter } from 'vue-router'

defineOptions({ name: 'BackButton' })

const props = defineProps({
  fallback: { type: String, default: '/' },
})

const router = useRouter()

const goBack = () => {
  // La longueur inclut aussi les pages externes et les entrées suivantes.
  if (router.options.history.state.back) {
    router.back()
  } else {
    // Remplacer la page évite de la retrouver au prochain retour.
    router.replace(props.fallback)
  }
}
</script>

<template>
  <button
    type="button"
    @click="goBack"
    class="w-10 h-10 -ml-2 rounded-full bg-transparent flex items-center justify-center text-gray-900 dark:text-white hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    aria-label="Retour à la page précédente"
  >
    <span class="material-icons-round text-2xl" aria-hidden="true">arrow_back</span>
  </button>
</template>
