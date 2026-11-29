// Unit tests of the picture link formats; the
// engine side is tested in engines/tests (test_formulas, test_pure).
// Run: node --test scripts/test-image-links.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkPreview, linkTemplate, pictureLink, templateError } from '../src/shared/imageLinks.ts'
import { cleanSettingsPatch } from '../src/main/safety.ts'

test('Obsidian links by default; each format has its template', () => {
  assert.equal(linkTemplate(undefined), '![[{name}]]')
  assert.equal(linkPreview(undefined, undefined, false), '![[Brown, 2017 page0016-1.png]]')
  assert.equal(linkPreview('markdown', undefined, false), '![Image](<Brown, 2017 page0016-1.png>)')
  assert.equal(linkPreview('markdown-path', undefined, true), '![Image](<../Pictures/Brown, 2017 images/Brown, 2017 page0016-1.png>)')
  assert.equal(linkPreview('custom', '<img src="{folder}/{name}" data-page="{page}">', false), '<img src="Brown, 2017 images/Brown, 2017 page0016-1.png" data-page="16">')
})

test('a custom template is checked; a bad one gives Obsidian links', () => {
  assert.equal(templateError('![{alt}]({folder}/{name})'), null)
  assert.match(templateError('![{alt}]()')!, /\{name\}/)
  assert.match(templateError('![[{nom}]]')!, /Unknown variable \{nom\}/)
  assert.match(templateError('![[{name}]]\n')!, /one line/)
  assert.ok(templateError(''))
  assert.ok(templateError('{name}'.repeat(40)))
  assert.equal(linkTemplate('custom', '{nom}'), '![[{name}]]')
})

test('the alternative text cannot close the link early', () => {
  assert.equal(pictureLink('![{alt}](<{name}>)', { name: 'a b.png', alt: 'Fig [1]' }), '![Fig 1](<a b.png>)')
})

test('settings keep a valid format and template only', () => {
  assert.deepEqual(cleanSettingsPatch({ imageLinks: 'markdown-path', imageLinkTemplate: '![[{name}]]' }), { imageLinks: 'markdown-path', imageLinkTemplate: '![[{name}]]' })
  assert.deepEqual(cleanSettingsPatch({ imageLinks: 'html', imageLinkTemplate: '![[{name}]]\n# injected' }), {})
})
