import { createRouter, createWebHistory } from 'vue-router'
import { nextTick } from 'vue'

const Home = () => import('@/views/home.vue')
const Profil = () => import('@/views/profil.vue')
const Proches = () => import('@/views/proches.vue')
const Lignes = () => import('@/views/lignes.vue')
const Arret = () => import('@/views/arret.vue')
const ArretFromLigne = () => import('@/views/arretFromLigne.vue')
const InfosTrafic = () => import('@/views/infos-trafic.vue')
const Message = () => import('@/views/message.vue')
const Vehicule = () => import('@/views/vehicule.vue')
const ConditionsUtilisation = () => import('@/views/conditions-utilisation.vue')
const PolitiqueConfidentialite = () => import('@/views/politique-confidentialite.vue')

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior() {
    return { left: 0, top: 0 }
  },
  routes: [
    {
      path: '/profil',
      name: 'profil',
      component: Profil,
      meta: {
        title: 'Mon profil — Ginku',
        description: 'Personnalisez l’apparence de Ginku depuis votre profil.',
      },
    },
    {
      path: '/profil/accessibilite-ia',
      name: 'accessibilite-ia',
      component: () => import('@/views/accessibilite-ia.vue'),
      meta: {
        title: 'Luma · Accessibilité IA (Béta) — Ginku',
        description: 'Réglez le contraste et le thème de Ginku avec Luma, votre assistante d’accessibilité.',
        hideFooter: true,
        hideBottomNav: true,
      },
    },
    {
      path: '/',
      name: 'home',
      component: Home,
      meta: {
        title: 'Ginku — Horaires bus et tram en temps réel à Besançon',
        description: 'Consultez les horaires de bus et tramway Ginko en temps réel à Besançon et dans le Grand Besançon. Lignes, arrêts, favoris et infos trafic, tout en un clic.'
      },
    },
    {
      path: '/proches',
      name: 'proches',
      component: Proches,
      meta: {
        title: 'Arrêts proches — Ginku',
        description: 'Trouvez les arrêts de bus et tram Ginko autour de vous, consultez les prochains passages et ouvrez un itinéraire rapide vers l’arrêt choisi.'
      },
    },
    {
      path: '/lignes',
      name: 'lignes',
      component: Lignes,
      meta: {
        title: 'Toutes les lignes — Ginku',
        description: 'Découvrez toutes les lignes de bus et tramway Ginko à Besançon. Consultez les horaires en temps réel et les itinéraires.'
      },
    },
    {
      path: '/arret/:nom',
      name: 'ArretNomView',
      component: Arret,
      meta: {
        title: 'Arrêt — Ginku',
        description: 'Consultez les horaires en temps réel à cet arrêt Ginko à Besançon.'
      },
    },
    {
      path: '/arretFromLigne/:idLigne/:idVariante/:numLigne',
      name: 'ArretFromLigneView',
      component: ArretFromLigne,
      props: true,
      meta: {
        title: 'Arrêts de la ligne — Ginku',
        description: 'Liste des arrêts et horaires de cette ligne Ginko à Besançon.'
      },
    },
    {
      path: '/infos',
      name: 'InfosTrafic',
      component: InfosTrafic,
      meta: {
        title: 'Infos trafic — Ginku',
        description: 'Consultez les informations de trafic en temps réel du réseau Ginko à Besançon : perturbations, incidents et messages importants.'
      },
    },
    {
      path: '/infos-transport/:id',
      redirect: (to) => ({ name: 'VehiculePage', params: { num: to.params.id } }),
    },
    {
      path: '/vehicules/:num',
      name: 'VehiculePage',
      component: Vehicule,
      meta: {
        title: 'Véhicule — Ginku',
        description: 'Consultez les équipements et informations d\'un véhicule urbain bus ou tram du réseau Ginko.'
      },
    },
    {
      path: '/message/:idLigne',
      name: 'MessagePage',
      component: Message,
      props: true,
      meta: {
        title: 'Messages ligne — Ginku',
        description: 'Messages et informations spécifiques à cette ligne Ginko.'
      },
    },
    {
      path: '/conditions-utilisation',
      name: 'ConditionsUtilisation',
      component: ConditionsUtilisation,
      meta: {
        title: 'Conditions d’utilisation — Ginku',
        description: 'Consultez les conditions d’utilisation du service Ginku.',
      },
    },
    {
      path: '/politique-confidentialite',
      name: 'PolitiqueConfidentialite',
      component: PolitiqueConfidentialite,
      meta: {
        title: 'Politique de confidentialité — Ginku',
        description: 'Découvrez comment Ginku protège votre vie privée et utilise les données nécessaires à son fonctionnement.',
      },
    },
  ],
})

const DEFAULT_TITLE = 'Ginku — Horaires bus et tram en temps réel à Besançon'
const DEFAULT_DESCRIPTION = 'Consultez les horaires de bus et tramway Ginko en temps réel à Besançon et dans le Grand Besançon. Lignes, arrêts, favoris et infos trafic, tout en un clic.'

// Fonction pour mettre à jour une balise meta
function updateMetaTag(name, content, isProperty = false) {
  const attr = isProperty ? 'property' : 'name'
  let element = document.querySelector(`meta[${attr}="${name}"]`)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attr, name)
    document.head.appendChild(element)
  }
  element.setAttribute('content', content)
}

router.beforeEach((to) => {
  let title = to.meta.title || DEFAULT_TITLE
  let description = to.meta.description || DEFAULT_DESCRIPTION
  let url = `https://ginku.diogo-andrade.org${to.path}`

  // Mettre à jour les titres dynamiques avec les params de la route
  if (to.name === 'ArretNomView' && to.params.nom) {
    title = `Arrêt ${decodeURIComponent(to.params.nom)} — Ginku`
    description = `Horaires en temps réel de l'arrêt ${decodeURIComponent(to.params.nom)} du réseau Ginko à Besançon.`
  }
  if (to.name === 'ArretFromLigneView' && to.params.numLigne) {
    title = `Ligne ${to.params.numLigne} — Arrêts — Ginku`
    description = `Liste des arrêts et horaires de la ligne ${to.params.numLigne} du réseau Ginko à Besançon.`
  }
  if (to.name === 'VehiculePage' && to.params.num) {
    title = `Véhicule ${to.params.num} — Ginku`
    description = `Informations et équipements du véhicule ${to.params.num} du réseau urbain Ginko.`
  }

  // Mettre à jour le titre de la page
  document.title = title

  // Mettre à jour les meta tags
  updateMetaTag('description', description)
  updateMetaTag('og:title', title, true)
  updateMetaTag('og:description', description, true)
  updateMetaTag('og:url', url, true)
  updateMetaTag('twitter:title', title)
  updateMetaTag('twitter:description', description)

  // Mettre à jour la balise canonical
  let canonical = document.querySelector('link[rel="canonical"]')
  if (!canonical) {
    canonical = document.createElement('link')
    canonical.setAttribute('rel', 'canonical')
    document.head.appendChild(canonical)
  }
  canonical.setAttribute('href', url)
})

router.afterEach(() => {
  nextTick(() => {
    const main = document.getElementById('main-content')
    if (!main) return
    const h1 = main.querySelector('h1')
    if (h1) {
      h1.setAttribute('tabindex', '-1')
      h1.focus()
    } else {
      main.focus()
    }
  })
})

export default router
