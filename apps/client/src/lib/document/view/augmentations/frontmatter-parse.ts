/**
 * The editor's markdown: the document's own (`markdown-syntax.ts`) with the body of the
 * [[Frontmatter]] block coloured as YAML.
 *
 * The block itself is parsed by `frontmatter/frontmatter-block.ts`, for every reader. Only the
 * colouring lives here, because it needs `@codemirror/lang-yaml`, which only the editor loads: the
 * Headless Client reads the same documents and does not ship a YAML grammar.
 */

import { yaml } from '@codemirror/lang-yaml'
import { parseMixed, type SyntaxNodeRef } from '@lezer/common'
import type { MarkdownConfig, MarkdownExtension } from '@lezer/markdown'

import { FRONTMATTER_CONTENT } from '../../frontmatter/frontmatter-block'
import { documentMarkdownExtensions } from '../../markdown-syntax'

/**
 * The body is YAML, highlighted by the real grammar — the same thing a [[Fenced Code Block]]
 * does for its info-string, so Frontmatter is not the one panel in the editor deliberately
 * left uncoloured. `@codemirror/lang-yaml` is small and synchronous; the fence's lazy
 * `codeLanguages` machinery is keyed to info-strings and does not reach a custom node.
 */
export const FrontmatterYaml: MarkdownConfig = {
    wrap: parseMixed((node: SyntaxNodeRef) => (node.name === FRONTMATTER_CONTENT ? { parser: yaml().language.parser } : null)),
}

/** Every parser extension the editor's markdown language is built with. */
export const editorMarkdownExtensions: MarkdownExtension[] = [...documentMarkdownExtensions, FrontmatterYaml]
