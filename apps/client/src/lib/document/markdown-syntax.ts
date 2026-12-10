/**
 * The markdown a document is written in, as a `@lezer/markdown` configuration: GFM, `==highlight==`,
 * a url with any host, and [[Frontmatter]] as one block.
 *
 * Every reader of a document outside the editor parses with this list: search and the index
 * (`inline-html.ts`), the read-only line (`inline-parts.ts`), and through them the Headless Client.
 * The editor parses with the same list plus YAML colouring of the Frontmatter
 * (`view/augmentations/frontmatter-parse.ts`), which adds nodes inside the metadata and nothing
 * else, so a url, a tag or a heading is found in the same place by every reader.
 *
 * Nothing here may import a package only the editor has. The Headless Client bundles this file
 * and installs only its own dependencies, and its build refuses a bare import of any other package.
 */

import { GFM, type MarkdownExtension } from '@lezer/markdown'

import { Frontmatter } from './frontmatter/frontmatter-block'
import { Highlight } from './view/augmentations/highlight-mark'
import { SchemeUrlAutolink } from './view/augmentations/scheme-url-autolink'

/** The parser extensions a document is read with, outside the editor and inside it. */
export const documentMarkdownExtensions: MarkdownExtension[] = [...GFM, Highlight, SchemeUrlAutolink, Frontmatter]
