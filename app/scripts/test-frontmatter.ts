// Unit test of the frontmatter profiles. Run: node --test scripts/test-frontmatter.ts (from app/)
// Rendering is checked on the same cases as the engine's (engines/tests/frontmatter_vectors.json).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cleanSettingsPatch } from '../src/main/safety.ts'
import { BUILTIN_PROFILES, jobFrontmatter, profileIdFor, profilesError, propertiesError, renderFrontmatter, type Profile, type Values } from '../src/shared/frontmatter.ts'

const vectors = JSON.parse(readFileSync(new URL('../../engines/tests/frontmatter_vectors.json', import.meta.url), 'utf-8')) as {
  values: Values
  render: { name: string; properties: string[][]; values?: Values; expected: string[] }[]
  errors: { name: string; properties: string[][] }[]
}
const props = (pairs: string[][]) => pairs.map(([key, value]) => ({ key, value }))

test('the shared vectors render as the engine does', () => {
  for (const c of vectors.render) {
    assert.equal(propertiesError(props(c.properties)), null, c.name)
    assert.equal(renderFrontmatter(props(c.properties), { ...vectors.values, ...c.values }), ['---', ...c.expected, '---', '', ''].join('\n'), c.name)
  }
})

test('the shared bad profiles are rejected', () => {
  for (const c of vectors.errors) assert.notEqual(propertiesError(props(c.properties)), null, c.name)
  assert.notEqual(propertiesError(props(Array.from({ length: 41 }, (_, i) => [`k${i}`, '']))), null)
  assert.notEqual(propertiesError(props([['a', 'x'.repeat(501)]])), null)
})

test('the built-in profiles are valid and the CSL one starts with the CSL names', () => {
  for (const b of BUILTIN_PROFILES) assert.equal(propertiesError(b.properties), null, b.id)
  assert.deepEqual(BUILTIN_PROFILES[1].properties.slice(0, 6).map((q) => q.key), ['title', 'author', 'issued', 'container-title', 'DOI', 'URL'])
})

const mine: Profile = { id: 'p1', name: 'Mine', builtin: false, properties: props([['title', '{title}']]) }

test('settings validation keeps good profiles and drops bad ones', () => {
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfiles: [mine] }), { frontmatterProfiles: [mine] })
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfiles: [{ ...mine, builtin: true }] }), {})
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfiles: [mine, mine] }), {})
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfiles: [{ ...mine, id: 'minimal' }] }), {})
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfiles: [{ ...mine, name: ' ' }] }), {})
  assert.equal(profilesError(Array.from({ length: 51 }, (_, i) => ({ ...mine, id: `p${i}` }))) === null, false)
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfile: { pdf: 'csl', audio: 'none' } }), { frontmatterProfile: { pdf: 'csl', audio: 'none' } })
  assert.deepEqual(cleanSettingsPatch({ frontmatterProfile: { video: 'csl' } }), {})
})

test('the old on/off switch is read as a profile choice', () => {
  assert.equal(profileIdFor({}, 'pdf'), 'minimal')
  assert.equal(profileIdFor({ frontmatterProfile: { audio: 'none' } }, 'audio'), 'none')
  assert.equal(profileIdFor({ frontmatterProfile: { audio: 'csl' } }, 'audio'), 'csl')
  assert.deepEqual(jobFrontmatter({ frontmatterProfile: { pdf: 'none' } }, 'pdf'), { frontmatter: false })
})

test('the job carries the chosen profile; Minimal and a deleted profile send none', () => {
  assert.deepEqual(jobFrontmatter({}, 'pdf'), { frontmatter: true })
  assert.deepEqual(jobFrontmatter({ frontmatterProfile: { pdf: 'gone' } }, 'pdf'), { frontmatter: true })
  assert.deepEqual(jobFrontmatter({ frontmatterProfile: { pdf: 'p1' }, frontmatterProfiles: [mine] }, 'pdf'), { frontmatter: true, frontmatter_profile: { properties: mine.properties } })
  assert.equal(jobFrontmatter({ frontmatterProfile: { audio: 'csl' } }, 'audio').frontmatter_profile?.properties.length, 11)
})
