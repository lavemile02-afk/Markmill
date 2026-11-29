// Unit tests of the engine and language choice (shared/engines.ts).
// Run: node --test scripts/test-engines.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chosenEngine, cohereLanguage, defaultLanguage, toolEngines } from '../src/shared/engines.ts'
import { cleanSettingsPatch, isSpeakers } from '../src/main/safety.ts'

const audio = { id: 'audio' as const, component: 'audio-cohere', engines: ['audio-parakeet'] }
const pdf = { id: 'pdf' as const, component: 'pdf-docling' }
const only = (...ids: string[]) => (id: string) => ids.includes(id)

test('the default engine first, then the optional ones', () => {
  assert.deepEqual(toolEngines(audio), ['audio-cohere', 'audio-parakeet'])
  assert.deepEqual(toolEngines(pdf), ['pdf-docling'])
})

test('Cohere by default; Parakeet when chosen, or when it is the only one installed', () => {
  assert.equal(chosenEngine(audio, {}, only('audio-cohere', 'audio-parakeet')), 'audio-cohere')
  assert.equal(chosenEngine(audio, { audioEngine: 'audio-parakeet' }, only('audio-cohere', 'audio-parakeet')), 'audio-parakeet')
  assert.equal(chosenEngine(audio, {}, only('audio-parakeet')), 'audio-parakeet') // Parakeet alone is enough
  assert.equal(chosenEngine(audio, { audioEngine: 'audio-parakeet' }, only('audio-cohere')), 'audio-cohere') // chosen but not installed
  assert.equal(chosenEngine(audio, {}, only()), 'audio-cohere') // nothing installed: the default, to install
  assert.equal(chosenEngine(pdf, { audioEngine: 'audio-parakeet' }, only('pdf-docling')), 'pdf-docling')
})

test('a valid language for Cohere: the chosen one, else the computer\'s, else English', () => {
  assert.equal(cohereLanguage('es', 'fr-CA'), 'es')
  assert.equal(cohereLanguage('auto', 'fr-CA'), 'fr') // the default setting
  assert.equal(cohereLanguage(undefined, 'de-DE'), 'de')
  assert.equal(defaultLanguage('sv-SE'), 'en') // not one of Cohere's languages
  assert.equal(defaultLanguage('zh_CN'), 'zh')
})

test('several speakers: "auto" or 2 to 20', () => {
  assert.ok(isSpeakers('auto'))
  assert.ok(isSpeakers(3))
  assert.ok(!isSpeakers(1))
  assert.ok(!isSpeakers(21))
  assert.ok(!isSpeakers(2.5))
  assert.ok(!isSpeakers('3'))
})

test('the engine setting accepts only the two audio engines', () => {
  assert.deepEqual(cleanSettingsPatch({ audioEngine: 'audio-parakeet' }), { audioEngine: 'audio-parakeet' })
  assert.deepEqual(cleanSettingsPatch({ audioEngine: 'pdf-docling' }), {})
})
