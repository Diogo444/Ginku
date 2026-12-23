import { GoogleGenAI } from '@google/genai'
import { loadConfig } from '../config/env.js'
import { createGeminiClient } from '../clients/gemini.js'
import { lumaTools } from '../modules/luma/luma.tools.js'
import { createLumaService } from '../modules/luma/luma.service.js'

// Messages synthétiques uniquement. Les compteurs sont ceux de la réponse Gemini,
// sans requête countTokens supplémentaire et sans journaliser les messages réels.
const { geminiApiKey } = loadConfig()
if (!geminiApiKey) throw new Error('GEMINI_API_KEY est nécessaire pour mesurer Gemini.')
const sdk = new GoogleGenAI({ apiKey: geminiApiKey })
const scopeSdk = new GoogleGenAI({ apiKey: geminiApiKey, httpOptions: { apiVersion: 'v1beta' } })
let usage = {}
let calls = 0
function measureApi(api) {
  return { async create(...args) {
    calls++
    const response = await api.create(...args)
    for (const [key, value] of Object.entries(response.usage ?? {})) {
      if (typeof value === 'number') usage[key] = (usage[key] ?? 0) + value
    }
    return response
  } }
}
const gemini = createGeminiClient({ apiKey: geminiApiKey, client: {
  interactions: measureApi(sdk.interactions), decisions: measureApi(scopeSdk.decisions),
} })
const appearance = {
  theme: 'light', highContrast: false, custom: false, style: {},
  colors: {
    background: '#F8FAFC', surface: '#FFFFFF', text: '#111827', surfaceText: '#111827', heading: '#111827',
    secondaryText: '#4B5563', button: '#C52D45', buttonText: '#FFFFFF', secondaryButton: '#F1F5F9', secondaryButtonText: '#111827',
    input: '#FFFFFF', inputText: '#111827', placeholder: '#4B5563', link: '#C52D45', icon: '#C52D45', accent: '#C52D45',
    border: '#6B7280', focus: '#C52D45', navigation: '#FFFFFF', navigationText: '#111827', navigationIcon: '#C52D45',
  },
}
const rows = []
async function measure(label, execute) {
  usage = {}
  const start = performance.now()
  const before = calls
  const result = await execute()
  rows.push({
    cas: label, ms: Math.round(performance.now() - start), appels: calls - before,
    entrée: usage?.total_input_tokens ?? null, sortie: usage?.total_output_tokens ?? null,
    réflexion: usage?.total_thought_tokens ?? null, cache: usage?.total_cached_tokens ?? null, total: usage?.total_tokens ?? null,
    fonctions: (result.calls ?? result.actions ?? []).map(({ name }) => name).join(', ') || 'texte',
  })
  return result
}
for (const [label, message] of [
  ['thème', 'Passe en mode sombre.'],
  ['couleurs', 'Je veux le fond rouge et le texte bleu.'],
  ['couleurs + style', 'Mets les liens en bleu, les icônes en vert et agrandis les boutons.'],
  ['typographie', 'Agrandis le texte et souligne les liens.'],
]) await measure(label, () => gemini.generate(message, lumaTools, appearance))
const service = createLumaService(gemini)
const first = await measure('mémoire 1', () => service.ask('Mets les icônes à 28 pixels.', null, [], appearance))
await measure('mémoire 2', () => service.ask('Agrandis-les encore un peu.', first.contextId,
  first.actions?.map(({ name, style }) => ({ name, status: 'saved', style })) ?? [],
  { ...appearance, style: { iconSize: 28 } }))
console.table(rows)
const sorted = rows.map(({ ms }) => ms).sort((a, b) => a - b)
console.log('Latence médiane (ms) :', (sorted[2] + sorted[3]) / 2, '| Tokens totaux :', rows.reduce((sum, row) => sum + (row.total ?? 0), 0))
