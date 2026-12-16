---
name: etherpk
description: "EtherPK graph folders: plain markdown with [[wikilinks]] that the EtherPK app opens as a folder graph and publishes as a static website. Use to create a blog, docs site or wiki folder in EtherPK format; to write or edit pages, journal entries, tasks or frontmatter in a folder that holds journals/ and pages/ or an AGENTS.md written by EtherPK; to set up, check or publish a publication (public and publications frontmatter, a page with a publication mapping, etherpk-mcp publish); or when the user names an EtherPK synced graph or the etherpk MCP tools are connected."
license: Elastic-2.0
---

# EtherPK graph folders

EtherPK is a notes app over plain markdown. A **graph folder** holds one knowledge graph:
`pages/` (one page per file), `journals/` (one entry per day), `assets/` (images and files) and
`etherpk/` (the app's own settings). A person opens the folder in EtherPK, in a Chromium-based
desktop browser, and works in it while you work on the files: EtherPK reloads a file when it
changes on disk. Public pages become a static website through a **publication**, published from
the app or with `etherpk-mcp`, EtherPK's Headless Client on npm.

Work through the steps in order. Each one ends on a check.

## 1. Choose the route

| What you find | Route |
| --- | --- |
| The user names a synced EtherPK graph, or the `etherpk` MCP tools serve one (`graph_info` says it is synced) | **MCP.** A synced graph has no folder on this device. Read and write it through the `etherpk` tools only, as their own instructions describe, and use step 5 for its publications. |
| A folder with `etherpk/mirror.json` | A **Local Mirror** of a synced graph: the file names the graph, and the folder's `AGENTS.md` says it is read only. EtherPK rewrites every file in it from the server, so work on that graph through the MCP route. A folder with `etherpk/graph.json` and no `mirror.json` is not a mirror: an exported graph carries one too. |
| A folder with `journals/` and `pages/` | An existing **folder graph**. Go to step 3. When the `etherpk` MCP tools serve this folder (`graph_info` shows its path), edit and search through them, since they keep the format intact. |
| No folder yet, and the user wants a blog, docs site or wiki | Make one in step 2. |

When the MCP route applies and the `etherpk` tools are not connected, tell the user to open
**Settings → Agents** in EtherPK for that graph. It shows the commands that sign this device in
and connect their agent, for example:

```sh
claude mcp add --scope user etherpk -- npx @appsoftwareltd/etherpk-mcp serve --sync-server <url> --graph <graph id>
```

Then stop until they have restarted the agent with the tools connected.

**Check:** you know the route, and on the MCP route the `etherpk` tools answer `graph_info`.

## 2. Create a new graph folder

1. Choose the folder: the one the user named, otherwise `docs/`, `blog/` or `wiki/` at the
   project root. It is new or empty, and outside any other graph folder.
2. Copy a starter from this skill's `assets/` folder, all of it, dot-files included:
   `assets/docs/` for a docs site or a wiki, `assets/blog/` for a blog. This skill's folder is
   the one holding this `SKILL.md`, usually `.claude/skills/etherpk/` or `.agents/skills/etherpk/`
   in the project, or under the home folder when it was installed for every project.

   ```sh
   mkdir -p <folder> && cp -R <this skill's folder>/assets/docs/. <folder>/
   mv <folder>/AGENTS.template.md <folder>/AGENTS.md
   mv <folder>/CLAUDE.template.md <folder>/CLAUDE.md
   ```

   The starter keeps `AGENTS.md` and `CLAUDE.md` as `AGENTS.template.md` and `CLAUDE.template.md`,
   so that a copy of this skill holds no instruction file of its own. Rename both, as above.

3. Name the site. The publication page is `pages/Docs.md` (or `pages/Blog.md`), and its
   `title:` is the site's name, for example `Tally Docs`. Change the `title:` and rename the file
   to the same name (`pages/Tally Docs.md`). Set `publication.id` to a short id of lower-case
   letters, digits and hyphens (`tally-docs`), and put that id in place of `docs` (or `blog`) in
   every page's `publications:` list.
4. Rewrite, rename or delete the sample pages, and add as many pages as the content needs, in
   step 4. Keep `AGENTS.md`, `CLAUDE.md` and the two `.gitkeep` files as they are: EtherPK owns the
   first two, and the `.gitkeep` files keep the empty folders in git.
5. Add a line to the project's own `AGENTS.md` (or `CLAUDE.md`), so an agent started in the
   project finds the format:

   ```markdown
   `<folder>/` is an EtherPK graph folder. Read `<folder>/AGENTS.md` before editing files in it.
   ```

**Check:** the folder holds `AGENTS.md`, `CLAUDE.md`, `journals/.gitkeep`, `pages/.gitkeep` and
the renamed publication page, and every `publications:` list names the new id.

## 3. Read the format

Read the folder's `AGENTS.md` in full before you write a file in it. Its EtherPK section is the
format reference: page names and identity, frontmatter, outliner blocks, tasks and their comments, flashcards, links, inline maths, assets,
maps, apps (an `app` block is an HTML document EtherPK runs in the page), mind maps, protected documents, and the rules that keep a file readable by EtherPK. EtherPK rewrites that
section to match the version the user runs, so where it and this skill differ, follow
`AGENTS.md`. The format has a name and a version, the EtherPK Format, and its specification is at
<https://docs.etherpk.com/etherpk-format>.

Before you write an app, read <https://docs.etherpk.com/interactive-apps>: its frame has no
network and no storage, and its height has limits. Then run
`npx @appsoftwareltd/etherpk-mcp@latest app check <page>`, which runs each app in the page as
EtherPK does and says what fails.

**Check:** you have read the whole EtherPK section.

## 4. Write the content

- One page per file, `pages/<Title>.md`, with `title: <Title>` in its frontmatter.
- A graph with no publication yet gets one from a starter: copy `assets/docs/pages/Docs.md` (or
  `assets/blog/pages/Blog.md`) into its `pages/` and name it as in step 2.
- A page on the site carries both publishing keys:

  ```yaml
  public: true
  publications:
    - <id>
  ```

- The site's menu is the outline on the publication page: `- [[Page]]` for an entry, nested
  blocks for sub-entries, a plain block with nested blocks for a group, and `- [Text](https://...)`
  for an outside link. A public page left out of the menu is still on the site, reached through
  links and search.
- Link pages with `[[Page Title]]`. A link to a page that is not on the site goes to its 404 page.
- Write prices as they are, `$5 and $10`. Inline maths is a formula such as `$E=mc^2$`, with no
  space inside either `$`. A `$` with a digit after it closes nothing, so two prices on a line stay text.
- The theme shows the page title as the heading, so start a page's own headings at `##`.
- On a blog, a page with `date: YYYY-MM-DD` is a post, listed newest first, and a new post takes
  today's date. A page with no date, such as About, is a fixed page. A public journal entry
  (`journals/YYYY-MM-DD.md`) is a post too. The archive of every post is `posts.html`, which the
  menu can link as `- [All posts](posts.html)`.
- A page with `mindmap: true` in its frontmatter is a Mind Map, drawn from its outline: write it as
  any outline. Keep a written id (`- Beans ^k3j9a`) at the end of its line, and write new blocks
  above the `mindmap.map` fence that ends the page. To colour a node, give it an icon or connect
  two nodes, add a `fill`, `icon` or `link` line to that fence as the Mind maps part of `AGENTS.md`
  sets out, and change nothing else in it.
- A page with `template: true` in its frontmatter is a Template: a pattern the user copies with
  `/Template`, its `{{date}}`, `{{title}}` and other variables filled in on the copy. Keep it off
  the site by leaving out `public: true`. To write a page from one, copy its body and fill the
  variables in yourself, or pass `template` to the MCP `create_page` tool.
- A task's comments are the blocks under a `- Comments` block nested directly under the task.
  What is nested above that block is the task's description, and what is below the Comments block
  is its additional context. Add a comment at the end of the Comments block, starting the
  `- Comments` block as the task's last child when it has none (`AGENTS.md`, Task comments).
- A task nested under another is its subtask, still a task with its own checkbox and tags. A Kanban
  board reaches a subtask through its parent's card when the parent is on the same board, so write a
  checklist as tasks under a task, and a project's tasks under a plain `- [[Concept]]` block
  (`AGENTS.md`, Subtasks).
- A block with `[[Flashcard]]` on its first line is a Flashcard the user reviews in EtherPK, with
  the blocks nested under it as its answer. Each `==highlight==` on its first line is hidden in
  turn, and the nested blocks are then shown with the hidden words. A published site shows it as ordinary blocks, without the marker. Never
  write review dates or scores into a page (`AGENTS.md`, Flashcards).
- Put images in `assets/` and embed them as `![Alt text](../assets/<file>)`. A video (`.webm`, `.mp4`) or audio
  file (`.mp3`, `.m4a`, `.wav`, `.ogg`, `.opus`, `.flac`) is embedded the same way, on a line of its
  own, and gets a player. A video fills the text column. `![Alt text|480](…)` caps its width, as it does
  a picture's.
- To colour or underline a few words, write a text-level HTML element inside the line, such as
  `<span style="color: red">words</span>` or `<u>words</u>` (`AGENTS.md`, Inline HTML). Only `style`
  is kept, and only what changes how the text looks. Close the element on the same line.
- When you finish a page the user will want to read, end your message with its link:
  `<EtherPK address>/graph/folder/<folder name>/d/<page title>` (`AGENTS.md`, Giving the user a
  link to a page).
- To draw over an image, place it in an `excalidraw.drawing` fence and add shapes after it
  (`AGENTS.md`, Drawings). Add lines to a drawing and never change the ones already there.
- The publication's `theme:` sets the look. Left out, a docs site uses `etherpk-docs` and a blog
  `etherpk-blog`. The other bundled themes suit either kind: `etherpk-papermod`, `etherpk-stack`,
  `etherpk-terminal` and `etherpk-al-folio`. A custom theme is made in EtherPK's Theme editor or
  with the MCP theme tools.
- When the user knows the site's address, set `url: https://...` in the `publication:` mapping.
  The site then gets a sitemap, an `llms.txt` that lists its pages for agents, and a feed of its
  dated pages when it has any.

**Check:** every page meant for the site has `public: true` and the id in `publications:`, and
each one is in the menu or linked from a page that is.

## 5. Check with a dry run

```sh
npx -y @appsoftwareltd/etherpk-mcp@latest publish --folder <folder> --publication <id> --dry-run
```

It needs Node.js 24 or later, and `@latest` keeps `npx` from running an older copy it has cached. It renders the whole site, writes nothing, and prints a JSON report.
Read `errors`, `warnings`, `missingLinks`, `excluded` (the documents left out, counted by reason)
and `publicInNoPublication`, fix what they point to, then run it again. Over MCP, the `publish`
tool with `dryRun: true` returns the same report.

`chromium_unavailable` means a page holds a Mermaid diagram or a map, which a publish draws with a
browser. Ask the user to run `npx @appsoftwareltd/etherpk-mcp diagrams setup` once (it downloads
about 170 MB), or to set `ETHERPK_CHROMIUM` to the path of a Chromium already installed.

**Check:** the dry run reports `"ok": true`, no warnings, and only the missing links the user
wants.

## 6. Hand over

Tell the user how to open and publish the folder:

- **Open it in EtherPK.** In Chrome or Edge on the same device, go to
  <https://app.etherpk.com> (or their own EtherPK), select **New / Open Folder Graph** on the
  Graphs page and pick the folder. Their edits and yours show up in each other.
  <https://docs.etherpk.com/folder-graphs>
- **Publish it.** In EtherPK: **Settings → Publish**, **Choose folder…**, then **Publish to
  folder**. Or from a terminal:

  ```sh
  npx @appsoftwareltd/etherpk-mcp@latest publish --folder <folder> --publication <id> --out <site folder>
  ```

  The site folder is a folder of its own, outside the graph folder, and `--out` is remembered
  after the first run. The published folder comes with a GitHub Pages workflow and a Cloudflare
  `wrangler.jsonc`. When the site lives in a GitHub repository, the user can publish straight to
  it instead: **A GitHub repository** in the same tab, or `--github <owner/name>` in place of
  `--out` with their token in `ETHERPK_GITHUB_TOKEN`. Only the user publishes there: your
  `publish` tool refuses a publication with a repository. <https://docs.etherpk.com/hosting-a-published-site>

Publish yourself when the user asks for it. Until then the dry run is your check.

**Check:** the user has the folder's path, the publication id, and both ways to publish.
