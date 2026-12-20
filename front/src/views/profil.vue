<script setup>
import BackButton from '@/components/BackButton.vue'
import ProfileIdentity from '@/components/ProfileIdentity.vue'
import ContrastSetting from '@/components/ContrastSetting.vue'
import DataExport from '@/components/DataExport.vue'
import DataImport from '@/components/DataImport.vue'
import ThemeSetting from '@/components/ThemeSetting.vue'
import ColorSetting from '@/components/ColorSetting.vue'
import InterfaceSetting from '@/components/InterfaceSetting.vue'

defineOptions({ name: 'ProfilPage' })

const legalLinks = [
  { title: 'Politique de confidentialité', icon: 'privacy_tip', to: '/politique-confidentialite' },
  { title: 'Conditions d’utilisation', icon: 'description', to: '/conditions-utilisation' },
]
</script>

<template>
  <div data-ui-scope="profile" class="flex flex-col min-h-full w-full">
    <header data-ui-scope="header" class="sticky top-0 z-50 bg-background-light/95 dark:bg-background-dark/95 backdrop-blur-md px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-gray-100 dark:border-gray-800">
      <div class="flex items-center gap-2">
        <BackButton class="min-w-11 min-h-11" />
        <h1 class="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-white">Mon profil</h1>
      </div>
    </header>

    <div class="w-full max-w-2xl mx-auto px-4 sm:px-6 pt-5 pb-8 space-y-7">
      <ProfileIdentity />

      <section aria-labelledby="preferences-title" class="space-y-3">
        <div>
          <h2 id="preferences-title" class="text-base font-semibold text-gray-900 dark:text-white">Vos préférences</h2>
          <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">Ginku, à votre façon.</p>
        </div>

        <ThemeSetting />
        <ColorSetting />
        <InterfaceSetting />
        <ContrastSetting />
        <router-link to="/profil/accessibilite-ia"
          class="flex items-center gap-3 min-h-11 rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <span class="w-11 h-11 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center" aria-hidden="true">
            <span class="material-icons-round text-xl">forum</span>
          </span>
          <span class="flex-1 min-w-0">
            <span class="block text-sm font-semibold text-gray-900 dark:text-white">Accessibilité IA avec Luma (Béta)</span>
            <span class="block mt-1 text-xs text-gray-600 dark:text-gray-300">Adapter le contraste et le thème de Ginku.</span>
          </span>
          <span class="material-icons-round shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true">chevron_right</span>
        </router-link>
      </section>

      <section aria-labelledby="data-title" class="space-y-3">
        <h2 id="data-title" class="text-base font-semibold text-gray-900 dark:text-white">Vos données</h2>
        <DataExport />
        <DataImport />
      </section>

      <section aria-labelledby="support-title" class="space-y-3">
        <h2 id="support-title" class="text-base font-semibold text-gray-900 dark:text-white">Assistance</h2>
        <a href="mailto:ginku@diogo-andrade.org"
          class="flex items-center gap-3 min-h-11 rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <span class="w-11 h-11 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center" aria-hidden="true">
            <span class="material-icons-round text-xl">mail_outline</span>
          </span>
          <span class="flex-1 min-w-0">
            <span class="block text-sm font-semibold text-gray-900 dark:text-white">Contacter le support</span>
          </span>
          <span class="material-icons-round shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true">chevron_right</span>
        </a>
      </section>

      <nav aria-labelledby="legal-title" class="space-y-3">
        <h2 id="legal-title" class="text-base font-semibold text-gray-900 dark:text-white">Informations légales</h2>
        <router-link v-for="link in legalLinks" :key="link.to" :to="link.to"
          class="flex items-center gap-3 min-h-11 rounded-2xl bg-surface-light dark:bg-surface-dark p-4 sm:p-5 shadow-soft border border-gray-100 dark:border-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <span class="w-11 h-11 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center" aria-hidden="true">
            <span class="material-icons-round text-xl">{{ link.icon }}</span>
          </span>
          <span class="flex-1 min-w-0">
            <span class="block text-sm font-semibold text-gray-900 dark:text-white">{{ link.title }}</span>
            <span class="block mt-1 text-xs text-gray-600 dark:text-gray-300">{{ link.description }}</span>
          </span>
          <span class="material-icons-round shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true">chevron_right</span>
        </router-link>
      </nav>
    </div>
  </div>
</template>
