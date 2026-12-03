/**
 * The publishing tools (ADR 0082, 0084, 0086; [[2026-09-20 Headless Client Assets Rename And
 * Publishing]]): what the Client's Publish tab does, as plain functions over a
 * {@link HeadlessGraph}, beside `tools.ts` and under its rules. Thin over `publish-service.ts`,
 * which the Settings tab uses too, so a publication page an agent creates is the one a person
 * would have created.
 *
 * Three things are this host's own. The [[Publish Folder]] is configuration a person set on the
 * command line, never a tool argument: the site writer deletes strays from the paths it owns,
 * and a folder an agent inferred could lose real files to that rule. A [[Publish Repository]] is
 * set the same way, and only the person's own `etherpk-mcp publish` commits to it, with the
 * token in `ETHERPK_GITHUB_TOKEN`: a commit there can deploy the site, so the agent's tool checks
 * such a publication (a dry run) and never publishes it (ADR 0152). And a publish whose pages
 * hold Mermaid needs the browser `diagrams setup` installed; without one it refuses rather than
 * publishing a site with its diagrams turned to text.
 */

import { reachedWithin } from '#lib/reached-within.js'
import { selectDocuments } from '#lib/document/publish/selection.js'
import { isPublicationId } from '#lib/document/publish/publication.js'
import type { Publication } from '#lib/document/publish/types.js'
import { writeSite } from '#lib/document/publish/host/site-writer.js'
import { GitHubError, type GitHubRepository, createGitHubApi } from '#lib/document/publish/host/github-api.js'
import { describeGitHubError } from '#lib/document/publish/host/github-repository.js'
import { type RepositoryPublishResult, publishToRepository } from '#lib/document/publish/host/github-site-folder.js'
import {
    type PublicationChanges,
    createPublicationPage,
    runPublish,
    suggestPublicationId,
    summarisePublishing,
    updatePublicationPage,
} from '#lib/workspace/publish-service.js'

import { chromiumStatus, openDiagramRenderer } from './diagrams'
import { needsDrawings, openDrawingRenderer } from './drawing-pictures'
import { needsMaps, openMapRenderer } from './map-pictures'
import type { HeadlessGraph } from './headless-graph'
import { createNodePublishEnvironment, needsMermaid, nodeSiteFolder } from './publish-environment'
import {
    defaultPublishFoldersPath,
    publishFolderOf,
    publishFolderOverlap,
    publishGraphKey,
    publishRepositoryOf,
    readPublishFolders,
    repositoryLabel,
} from './publish-folders'
import { ToolError } from './tools'

/** What the tools need from the process: the environment and how this CLI is spelled for the user. */
export interface PublishHost {
    env?: NodeJS.ProcessEnv
    cmd?: string
    /**
     * Who reads the refusals: an agent over MCP (the default), or a person at the command line,
     * who has no `list_publications` tool to run.
     */
    via?: 'agent' | 'cli'
}

function hostOf(host: PublishHost | undefined): { env: NodeJS.ProcessEnv; cmd: string; via: 'agent' | 'cli' } {
    return { env: host?.env ?? process.env, cmd: host?.cmd ?? 'etherpk-mcp', via: host?.via ?? 'agent' }
}

/**
 * The refusal for an id no publication has, naming the ids there are. An agent is pointed at
 * its tool; a person at the command line, who has no agent tool to run, at the Publish tab.
 */
function publicationNotFound(id: string, publications: readonly Publication[], via: 'agent' | 'cli'): ToolError {
    const where = via === 'cli' ? 'Settings → Publish in EtherPK lists them.' : 'list_publications shows them.'
    const known = publications.length === 0 ? 'This graph defines no publication yet.' : `Its publications: ${publications.map((p) => p.id).join(', ')}.`
    return new ToolError('publication_not_found', `No publication has the id "${id}". ${known} ${where}`)
}

/**
 * The publication with this id, or the refusal a publish would give. The command line asks
 * before it remembers a publish folder, so a mistyped id is not written down.
 */
export async function findPublication(graph: HeadlessGraph, id: string, host?: PublishHost): Promise<Publication> {
    const { via } = hostOf(host)
    await graph.store.refresh()
    const { publications } = summarisePublishing((await graph.publishing.readSource()).source)
    const found = publications.find((p) => p.id === id.trim())
    if (!found) throw publicationNotFound(id, publications, via)
    return found
}

const OVERLAP_WORDS = { same: 'is the folder of', inside: 'is inside the folder of', contains: 'holds the folder of' } as const

/**
 * Refuse a Publish Folder that overlaps a served folder: the graph's own folder, one inside it, or
 * one holding it. A publish deletes the files it did not write from the folder it writes into
 * (`isOwnedPath`), which would take the graph's attachments, or mix the site's files into the
 * graph. Checked where a folder is set (`--out`) and again before every publish, since the
 * folder may have been set before this check existed. A synced graph has no folder here.
 */
export async function checkPublishFolder(graph: HeadlessGraph, publicationId: string, folder: string, host?: PublishHost): Promise<void> {
    if (graph.backend.kind !== 'folder') return
    const overlap = await publishFolderOverlap(graph.backend.path, folder)
    if (!overlap) return
    const { cmd, via } = hostOf(host)
    const command = `${cmd} publish --folder "${graph.backend.path}" --publication ${publicationId} --out <a folder outside the graph>`
    throw new ToolError(
        'publish_folder_overlaps_graph',
        `${folder} ${OVERLAP_WORDS[overlap]} the graph "${graph.name}" (${graph.backend.path}). A publish deletes the files it did not write from the folder it publishes into, so the site needs a folder of its own outside the graph. Nothing was published. ` +
            (via === 'cli' ? `Run: ${command}` : `Ask the user to run: ${command}`),
    )
}

/** The publication page's mapping and body, through the raw handles: what `publish-service` writes to. */
function frontmatterStore(graph: HeadlessGraph) {
    return {
        open: (concept: string) => graph.store.openRaw(concept),
        whenReady: (concept: string) => graph.store.whenReady(concept),
        createPage: (title: string, body?: string) => graph.store.createPage(title, body),
    }
}

async function settle(graph: HeadlessGraph): Promise<void> {
    const result = await graph.settle()
    if (!result.settled) throw new ToolError('not_settled', result.message)
}

/** Where a publication publishes from this machine: a folder, a repository, or neither. */
interface Destination {
    folder: string | null
    repository: GitHubRepository | null
}

/**
 * How a publication reads to an agent: its page's settings, and where this machine publishes it.
 * A repository shows as `owner/name#branch`; it is not the agent's to publish to.
 */
function publicationView(publication: Publication, destination: Destination) {
    return {
        id: publication.id,
        name: publication.name,
        page: publication.concept,
        kind: publication.kind,
        selection: publication.selection,
        home: publication.home ?? null,
        url: publication.url ?? null,
        theme: publication.theme,
        recent: publication.recent,
        includes: publication.includes,
        publishFolder: destination.folder,
        publishRepository: destination.repository ? repositoryLabel(destination.repository) : null,
    }
}

async function destinationsFor(graph: HeadlessGraph, env: NodeJS.ProcessEnv): Promise<(publicationId: string) => Destination> {
    const folders = await readPublishFolders(defaultPublishFoldersPath(env))
    const key = publishGraphKey(graph.backend, graph.graphId)
    return (publicationId) => ({ folder: publishFolderOf(folders, key, publicationId), repository: publishRepositoryOf(folders, key, publicationId) })
}

/** The publications the graph defines, the issues in their pages, and the public documents none takes. */
export async function listPublications(graph: HeadlessGraph, host?: PublishHost) {
    const { env } = hostOf(host)
    await graph.store.refresh()
    const { source, unsettled } = await graph.publishing.readSource()
    const summary = summarisePublishing(source)
    const destinationOf = await destinationsFor(graph, env)
    return {
        publications: summary.publications.map((p) => publicationView(p, destinationOf(p.id))),
        issues: summary.issues,
        publicInNoPublication: summary.publicInNoPublication,
        ...(unsettled.length > 0 ? { unsettled } : {}),
    }
}

export interface CreatePublicationArgs {
    /** The publication's display name, and the title of the page that defines it. */
    title: string
    /** Lower-case letters, digits and hyphens; from the title by default. */
    id?: string
    kind?: 'docs' | 'blog'
    selection?: 'named' | 'all-public'
    home?: string
    url?: string
    theme?: string
}

async function requireTheme(graph: HeadlessGraph, ref: string): Promise<void> {
    const environment = createNodePublishEnvironment({ graphTheme: (id) => graph.publishing.graphTheme(id) })
    try {
        await environment.loadTheme(ref)
    } catch (error) {
        throw new ToolError('invalid_argument', error instanceof Error ? error.message : String(error))
    }
}

/** Create a publication: a page whose frontmatter defines it and whose outline is its navigation. */
export async function createPublication(graph: HeadlessGraph, args: CreatePublicationArgs, host?: PublishHost) {
    const { env } = hostOf(host)
    const title = args.title.trim()
    if (title === '') throw new ToolError('invalid_argument', 'title must not be empty.')
    const id = (args.id ?? suggestPublicationId(title)).trim()
    if (!isPublicationId(id)) throw new ToolError('invalid_argument', `"${id}" is not a publication id: use lower-case letters, digits and hyphens, like "docs".`)
    const kind = args.kind ?? 'docs'
    if (kind !== 'docs' && kind !== 'blog') throw new ToolError('invalid_argument', 'kind must be "docs" or "blog".')
    const selection = args.selection ?? 'named'
    if (selection !== 'named' && selection !== 'all-public') throw new ToolError('invalid_argument', 'selection must be "named" or "all-public".')
    await graph.store.refresh()
    const before = summarisePublishing((await graph.publishing.readSource()).source)
    if (before.publications.some((p) => p.id === id)) throw new ToolError('already_exists', `A publication with the id "${id}" already exists (page "${before.publications.find((p) => p.id === id)!.concept}").`)
    if (graph.store.listDocuments().some((d) => d.key === title.toLowerCase() || d.aliases.some((a) => a.toLowerCase() === title.toLowerCase()))) {
        throw new ToolError('already_exists', `A document already answers to "${title}" - choose another title for the publication page.`)
    }
    if (args.theme) await requireTheme(graph, args.theme)
    const store = frontmatterStore(graph)
    const concept = await createPublicationPage(store, { title, id, kind, selection, home: args.home, url: args.url })
    // Settled before it is read back: a folder's source is its files, and the page is in a
    // buffer until the flush.
    await settle(graph)
    if (args.theme) {
        const created = summarisePublishing((await graph.publishing.readSource()).source).publications.find((p) => p.id === id)
        if (created) await updatePublicationPage(store, concept, created, { theme: args.theme })
        await settle(graph)
    }
    const after = summarisePublishing((await graph.publishing.readSource()).source).publications.find((p) => p.id === id)
    const destinationOf = await destinationsFor(graph, env)
    return { created: true, publication: after ? publicationView(after, destinationOf(id)) : { id, page: concept } }
}

export interface UpdatePublicationArgs {
    id: string
    changes: PublicationChanges
}

/** Change a publication's settings on its page: fields, the front-page count, include slots. */
export async function updatePublication(graph: HeadlessGraph, args: UpdatePublicationArgs, host?: PublishHost) {
    const { env } = hostOf(host)
    await graph.store.refresh()
    const all = summarisePublishing((await graph.publishing.readSource()).source).publications
    const current = all.find((p) => p.id === args.id.trim())
    if (!current) throw publicationNotFound(args.id, all, hostOf(host).via)
    const changes = args.changes ?? {}
    if (changes.kind !== undefined && changes.kind !== null && changes.kind !== 'docs' && changes.kind !== 'blog') throw new ToolError('invalid_argument', 'kind must be "docs" or "blog".')
    if (changes.selection !== undefined && changes.selection !== null && changes.selection !== 'named' && changes.selection !== 'all-public') throw new ToolError('invalid_argument', 'selection must be "named" or "all-public".')
    if (changes.recent !== undefined && changes.recent !== null && (!Number.isInteger(changes.recent) || changes.recent < 0)) throw new ToolError('invalid_argument', 'recent must be a non-negative whole number, or null for the default.')
    if (changes.theme) await requireTheme(graph, changes.theme)
    for (const page of Object.values(changes.includes ?? {})) {
        if (page && !graph.store.listDocuments().some((d) => d.key === page.trim().toLowerCase() || d.aliases.some((a) => a.toLowerCase() === page.trim().toLowerCase()))) {
            throw new ToolError('not_found', `No document is named "${page}" to fill the include.`)
        }
    }
    await updatePublicationPage(frontmatterStore(graph), current.concept, current, changes)
    await settle(graph)
    const after = summarisePublishing((await graph.publishing.readSource()).source).publications.find((p) => p.id === current.id)
    const destinationOf = await destinationsFor(graph, env)
    return { publication: publicationView(after ?? current, destinationOf(current.id)) }
}

export interface PublishArgs {
    id: string
    /**
     * Render and report, write nothing: how an agent checks a publication before anyone
     * publishes it. Needs no Publish Folder; a browser is still needed for Mermaid and maps,
     * since drawing them is part of what is checked.
     */
    dryRun?: boolean
    /**
     * The person's go-ahead, at the command line only (`--replace`), for a first publish to
     * replace files on a repository branch that does not say it holds this site.
     */
    replace?: boolean
}

/** A GitHub refusal or a refused branch, as this host words it: the token is an environment variable here. */
function repositoryRefusal(error: unknown, repo: GitHubRepository): unknown {
    if (error instanceof GitHubError) {
        return new ToolError('github_refused', `${describeGitHubError(error, repo, { replaceToken: 'Create a new token and put it in ETHERPK_GITHUB_TOKEN.' })} Nothing was published.`)
    }
    if (error instanceof Error && /knowledge graph/.test(error.message)) return new ToolError('repository_holds_graph', `${error.message} Nothing was published.`)
    return error
}

/** How many items fall under each key. */
function countBy<T>(items: readonly T[], keyOf: (item: T) => string): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const item of items) counts[keyOf(item)] = (counts[keyOf(item)] ?? 0) + 1
    return counts
}

/** The first entries of a long list, and how many there were. */
function head<T>(items: readonly T[], n = 20): { total: number; first: T[] } {
    return { total: items.length, first: items.slice(0, n) }
}

/**
 * Publish one publication into its Publish Folder and report. The folder is the one a person
 * set for this graph and publication on this machine (ADR 0086); a publish with Mermaid needs
 * the browser (ADR 0084). A dry run does everything but write, so it needs no folder.
 *
 * The result IS the report, trimmed to counts and first entries: nothing of it is written into
 * the folder, because a static host serves whatever the folder holds and the report names every
 * document the site leaves out, protected ones included. The documents left out are counted by
 * reason rather than listed: that is every document outside the publication, most of a large
 * graph. The command line prints {@link cliPublishOutput} instead, which names nothing the site
 * leaves out.
 */
export async function publish(graph: HeadlessGraph, args: PublishArgs, host?: PublishHost) {
    const { env, cmd, via } = hostOf(host)
    await graph.store.refresh()
    const { source, unsettled } = await graph.publishing.readSource()
    const summary = summarisePublishing(source)
    const publication = summary.publications.find((p) => p.id === args.id.trim())
    if (!publication) throw publicationNotFound(args.id, summary.publications, via)
    const { folder, repository } = (await destinationsFor(graph, env))(publication.id)
    const dryRun = args.dryRun === true
    const where = graph.backend.kind === 'folder' ? `--folder "${graph.backend.path}"` : `--graph "${graph.name}"`
    if (repository && !dryRun && via === 'agent') {
        throw new ToolError(
            'publishes_to_repository',
            `"${publication.name}" publishes to the GitHub repository ${repositoryLabel(repository)}, and an agent's publish never commits to a repository, because a commit there can deploy the site. Use dryRun to check it. To publish it, ask the user to run: ${cmd} publish ${where} --publication ${publication.id}`,
        )
    }
    const token = env.ETHERPK_GITHUB_TOKEN?.trim()
    if (repository && !dryRun && !token) {
        throw new ToolError(
            'no_github_token',
            `"${publication.name}" publishes to ${repositoryLabel(repository)}, and ETHERPK_GITHUB_TOKEN is not set. Set it to a GitHub token that may read and write the repository's Contents. Nothing was published.`,
        )
    }
    if (!folder && !repository && !dryRun) {
        throw new ToolError(
            'no_publish_folder',
            via === 'cli'
                ? `No publish folder or repository is set for "${publication.name}" on this machine. Run: ${cmd} publish ${where} --publication ${publication.id} --out <dir>, or --github <owner/name> - either is remembered.`
                : `No publish folder is set for "${publication.name}" on this machine. Ask the user to run: ${cmd} publish ${where} --publication ${publication.id} --out <dir> - that publishes once and remembers the folder for this tool.`,
        )
    }
    if (folder && !dryRun) await checkPublishFolder(graph, publication.id, folder, host)
    const selected = selectDocuments(source.documents, publication, summary.publications)
    const includeTexts = Object.values(publication.includes)
        .map((concept) => source.documents.find((d) => d.concept.toLowerCase() === concept.toLowerCase())?.text ?? '')
    const bodies = [...selected.included.map((d) => d.text), ...includeTexts]
    let renderer = null
    if (needsMermaid(bodies)) {
        renderer = await openDiagramRenderer(env)
        if (!renderer) {
            const status = await chromiumStatus(env, cmd)
            throw new ToolError(
                'chromium_unavailable',
                `"${publication.name}" has Mermaid diagrams, which a publish draws with a browser, and none is set up on this device. Ask the user to run: ${status.setupCommand} (or set ETHERPK_CHROMIUM to a Chromium on this machine). Nothing was published.`,
            )
        }
    }
    let maps = null
    if (needsMaps(bodies)) {
        maps = await openMapRenderer(env)
        if (!maps) {
            await renderer?.dispose()
            const status = await chromiumStatus(env, cmd)
            throw new ToolError(
                'chromium_unavailable',
                `"${publication.name}" has maps, which a publish draws as pictures with a browser, and none is set up on this device. Ask the user to run: ${status.setupCommand} (or set ETHERPK_CHROMIUM to a Chromium on this machine). Nothing was published.`,
            )
        }
    }
    let drawings = null
    if (needsDrawings(bodies)) {
        drawings = await openDrawingRenderer(env, source.readAsset)
        if (!drawings) {
            await renderer?.dispose()
            await maps?.dispose()
            const status = await chromiumStatus(env, cmd)
            throw new ToolError(
                'chromium_unavailable',
                `"${publication.name}" has drawings, which a publish draws as pictures with a browser, and none is set up on this device. Ask the user to run: ${status.setupCommand} (or set ETHERPK_CHROMIUM to a Chromium on this machine). Nothing was published.`,
            )
        }
    }
    try {
        const environment = createNodePublishEnvironment({ graphTheme: (id) => graph.publishing.graphTheme(id), renderer, maps, drawings })
        const run = await runPublish(publication, { source, environment, unsettled, destination: repository ? 'repository' : 'folder' })
        let committed: RepositoryPublishResult | null = null
        if (run.report.ok && repository && !dryRun) {
            try {
                const api = createGitHubApi({ token: token as string, baseUrl: env.ETHERPK_GITHUB_API_URL?.trim() || undefined })
                committed = await publishToRepository(
                    api,
                    repository,
                    { publicationId: publication.id, bundle: run.bundle, seeded: run.seeded, agentsMd: run.agentsMd },
                    { confirmed: args.replace === true },
                )
            } catch (error) {
                throw repositoryRefusal(error, repository)
            }
            if (committed.state === 'needs-confirmation') {
                const listed = committed.replaced.slice(0, 10).join(', ') + (committed.replaced.length > 10 ? ` and ${committed.replaced.length - 10} more` : '')
                throw new ToolError(
                    'repository_needs_confirmation',
                    `${repositoryLabel(repository)} does not hold this site yet, and publishing would replace or delete ${committed.replaced.length} file${committed.replaced.length === 1 ? '' : 's'} there that it did not write: ${listed}. Nothing was committed. Run the command again with --replace to publish anyway. The old versions stay in the branch's history.`,
                )
            }
        }
        const written =
            run.report.ok && folder && !dryRun
                ? await writeSite(nodeSiteFolder(folder), run.bundle, { seeded: run.seeded, agentsMd: run.agentsMd })
                : (committed?.written ?? null)
        const excludedByReason: Record<string, number> = {}
        for (const e of run.report.excluded) excludedByReason[e.reason] = (excludedByReason[e.reason] ?? 0) + 1
        return {
            ok: run.report.ok,
            ...(dryRun ? { dryRun: true as const } : {}),
            publication: run.report.publication,
            folder,
            ...(repository
                ? {
                      repository: repositoryLabel(repository),
                      // Null when nothing had changed, so nothing was committed.
                      commit: committed?.state === 'committed' ? committed.commit.url : null,
                  }
                : {}),
            written: written ? { written: written.written, unchanged: written.unchanged, deleted: head(written.deleted) } : null,
            included: head(run.report.included.map((d) => d.concept)),
            excluded: { total: run.report.excluded.length, byReason: excludedByReason },
            errors: run.report.errors,
            warnings: run.report.warnings,
            missingLinks: { ...head(run.report.missingLinks), byStatus: countBy(run.report.missingLinks, (link) => link.status) },
            assets: { copied: run.report.assets.copied.length, missing: run.report.assets.missing },
            collisions: run.report.collisions,
            // The addresses that lead on to a page, one for each alias of a published document.
            redirects: head(run.report.redirects.map((r) => ({ from: r.path, to: r.to }))),
            publicInNoPublication: run.report.publicInNoPublication,
            ...(unsettled.length > 0 ? { unsettled } : {}),
        }
    } finally {
        await renderer?.dispose()
        await maps?.dispose()
        await drawings?.dispose()
    }
}

/**
 * What `etherpk-mcp publish` prints: the tool's result with every name the site leaves out
 * reduced to a count. A scheduled publish's log can be as public as the site (a public CI run),
 * so links are counted by status (a "private" status says a hidden page exists), documents not
 * yet synced and public documents in no publication are counted, and warnings keep their codes
 * without the sentences that name pages. What was published, and the errors that stopped a
 * publish, are printed as they are: the site shows the one, and the other is what to fix.
 */
export function cliPublishOutput(result: Awaited<ReturnType<typeof publish>>) {
    const { unsettled, ...rest } = result
    return {
        ...rest,
        missingLinks: { total: result.missingLinks.total, byStatus: result.missingLinks.byStatus },
        warnings: { total: result.warnings.length, byCode: countBy(result.warnings, (warning) => warning.code) },
        publicInNoPublication: result.publicInNoPublication.length,
        ...(unsettled ? { unsettled: unsettled.length } : {}),
        note: 'Documents the site leaves out are counted here, not named. Settings → Publish in EtherPK shows the full report.',
    }
}

/**
 * How long `graph_info` waits for the publications. Reading them asks the relay how far each
 * document has moved, and that request waits for a reconnect if the socket drops under it.
 * `graph_info` is how an agent learns the copy is offline, so it answers without them.
 */
const PUBLISHING_READ_MS = 15_000

/** The publishing half of `graph_info`: each publication with its folder here, and whether diagrams can be drawn. */
export async function publishingInfo(graph: HeadlessGraph, host?: PublishHost, readMs = PUBLISHING_READ_MS) {
    const { env, cmd } = hostOf(host)
    const reading = graph.publishing.readSource()
    const read = await reachedWithin(reading, readMs)
    const destinationOf = await destinationsFor(graph, env)
    const chromium = await chromiumStatus(env, cmd)
    return {
        publications: read
            ? summarisePublishing((await reading).source).publications.map((p) => {
                  const { folder, repository } = destinationOf(p.id)
                  return { id: p.id, name: p.name, kind: p.kind, publishFolder: folder, publishRepository: repository ? repositoryLabel(repository) : null }
              })
            : null,
        ...(read ? {} : { note: 'The publications could not be read in time. list_publications waits for them.' }),
        mermaid: { available: chromium.executable !== null, ...(chromium.executable ? {} : { setup: chromium.setupCommand }) },
    }
}
