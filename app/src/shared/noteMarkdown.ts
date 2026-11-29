// The Note view's rendered mode. A note's text is untrusted (a PDF can say
// anything), so: no raw HTML, no bare links, links and pictures made inert.
import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({ html: false, linkify: false })
const esc = md.utils.escapeHtml

// A link shows where it goes but goes nowhere: the window never navigates.
md.renderer.rules.link_open = (tokens, i) => `<a title="${esc(tokens[i].attrGet('href') ?? '')}">`
// Local pictures cannot load in the sandboxed page: say what is there.
md.renderer.rules.image = (tokens, i) => `<span class="md-image">[image: ${esc(tokens[i].content || tokens[i].attrGet('src') || '')}]</span>`

// shortcut: also rewrites an embed inside a code block, upgrade if that is ever seen.
const OBSIDIAN_EMBED = /!\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

export function renderNote(text: string): string {
  const front = FRONTMATTER.exec(text)?.[0] ?? ''
  const body = text.slice(front.length).replace(OBSIDIAN_EMBED, '![$1]()')
  return (front ? `<pre class="md-front">${esc(front.trimEnd())}</pre>` : '') + md.render(body)
}
