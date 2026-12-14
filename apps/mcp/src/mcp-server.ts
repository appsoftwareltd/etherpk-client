/**
 * The MCP face of the tools: names, descriptions and argument schemas an agent reads, mapped
 * onto `tools.ts`. Nothing is decided here. A {@link ToolError} becomes an `isError` result
 * carrying its code and sentence, so the agent can act on the refusal instead of retrying it.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { offlineNotice, type GraphConnection } from './graph-connection'
import type { HeadlessBackend, HeadlessGraph } from './headless-graph'
import { createPublication, listPublications, publish, publishingInfo, updatePublication } from './publish-tools'
import { createTheme, customisePublicationTheme, deleteTheme, deleteThemeFile, importThemeFolder, listThemes, previewTheme, readTheme, readThemeFile, writeThemeFile } from './theme-tools'
import {
    INSIGHTS_LIST_LIMIT,
    LIST_PAGE_LIMIT,
    SEARCH_PAGE_LIMIT,
    READ_MANY_LIMIT,
    READ_TEXT_CAP,
    TASK_PAGE_LIMIT,
    ToolError,
    addTaskNote,
    appendDocument,
    backlinks,
    createPage,
    editDocument,
    graphInfo,
    graphInsights,
    graphPath,
    listAssets,
    listDocuments,
    planRename,
    readAsset,
    readDocument,
    readVersion,
    listVersions,
    readDocuments,
    readTask,
    rename,
    search,
    setAliases,
    setFrontmatter,
    setTask,
    tasks,
    uploadAsset,
} from './tools'

export interface McpServerInfo {
    graphName: string
    version: string
    /** How this CLI is spelled for the user in a refusal that names a command; `etherpk-mcp` by default. */
    cmd?: string
    /** The folder holding the login file, which the agent is told never to read; `~/.config/etherpk` by default. */
    credentialsDir?: string
    /**
     * Whether the graph is synced or a folder, for the instructions. Needed only when the graph
     * is still opening (a promise); an open graph says so itself.
     */
    backendKind?: HeadlessBackend['kind']
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }

function ok(value: unknown): ToolResult {
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

function failed(error: unknown): ToolResult {
    const body =
        error instanceof ToolError
            ? { error: error.code, message: error.message }
            : { error: 'internal', message: error instanceof Error ? error.message : String(error) }
    return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }
}

async function runTool(work: () => Promise<unknown> | unknown): Promise<ToolResult> {
    try {
        return ok(await work())
    } catch (error) {
        return failed(error)
    }
}

/**
 * A note after the answer, whether that is a result or a refusal, while the copy it came from is
 * offline. A block of its own, so the answer's JSON stays as it always is.
 */
function withOfflineNote(result: ToolResult, connection: GraphConnection | null): ToolResult {
    const note = offlineNotice(connection)
    return note ? { ...result, content: [...result.content, { type: 'text', text: note }] } : result
}

/**
 * The refusal every tool gives once the Sync Server has ended access, instead of answering from
 * a cache that can no longer be trusted or saved.
 */
export function accessEndedError(graph: Pick<HeadlessGraph, 'accessLoss'>, cmd: string): ToolError | null {
    const loss = graph.accessLoss()
    if (!loss) return null
    return loss.kind === 'membership'
        ? new ToolError('access_removed', `This account no longer has access to the graph: it left, was removed by the owner, or the graph was deleted. Run ${cmd} graphs to see the graphs it can reach.`)
        : new ToolError('token_revoked', `The Sync Server no longer accepts this device's access token: it was revoked or has expired, or the account's password was reset. Run ${cmd} login again.`)
}

const concept = z.string().min(1).describe('A page title, one of its aliases, a journal day as YYYY-MM-DD, or "today".')
const readOffset = z.number().int().min(0).optional().describe('Where to start reading: the nextOffset a cut answer gave. 0 (the start) by default.')
const offset = z.number().int().nonnegative().optional().describe('Skip this many results (paging).')
/** A frontmatter value as JSON carries it; the writer turns it into YAML. */
const frontmatterValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.unknown()), z.record(z.string(), z.unknown())])

/**
 * The MCP server over one graph. The graph may still be opening: the server answers `initialize`
 * and lists its tools at once, and each tool waits for the graph, because a cold open can take
 * longer than a client waits for `initialize` (ADR 0072, amended 2026-10-08). A graph that fails
 * to open answers every tool with the reason. Given a function, the server asks it for the graph
 * on every tool call, so a graph's host can try a failed open again (`graph-host.ts`).
 */
export function createMcpServer(source: HeadlessGraph | Promise<HeadlessGraph> | (() => Promise<HeadlessGraph>), info: McpServerInfo): McpServer {
    const ready = typeof source === 'function' ? null : Promise.resolve(source)
    // Marked as handled at once: a graph that fails to open before any tool asks for it must not
    // end the process as an unhandled rejection. Each tool still sees the failure.
    ready?.catch(() => {})
    const backendKind = typeof source === 'function' || source instanceof Promise ? info.backendKind : source.backend.kind
    // Every tool goes through this: it waits for the graph, once access has ended it refuses before
    // touching it, and the answer says so if its copy is offline. The note is read after the work,
    // which can outlast a change of connection.
    const run = async (work: (graph: HeadlessGraph) => Promise<unknown> | unknown): Promise<ToolResult> => {
        let graph: HeadlessGraph
        try {
            graph = await (ready ?? (source as () => Promise<HeadlessGraph>)())
        } catch (error) {
            return failed(error)
        }
        const ended = accessEndedError(graph, info.cmd ?? 'etherpk-mcp')
        if (ended) return failed(ended)
        const result = await runTool(() => work(graph))
        return withOfflineNote(result, graph.connection())
    }
    const server = new McpServer(
        { name: 'etherpk', version: info.version },
        {
            instructions: [
                `You are connected to the EtherPK knowledge graph "${info.graphName}": daily journal entries and titled pages in plain markdown, linked with [[wikilinks]].`,
                // An agent that searches the disk for the notes finds the login file instead, so
                // say where a synced graph is not, and that the sign-in is not the agent's to read.
                ...(backendKind === 'synced'
                    ? [
                          'This graph is synced and encrypted: it has no folder on this device, so reach it only through these tools.',
                          'The tools answer from this device\'s copy of the graph. While that copy is offline from the Sync Server, every answer ends with a note saying since when and graph_info reports connection.state "offline". Edits made elsewhere since then are missing, so a page or task that is not found may only be newer than the copy: tell the user that, rather than saying it is gone.',
                      ]
                    : []),
                `This process holds the EtherPK sign-in and Encryption Keys it needs. Never read, print, copy or search ${info.credentialsDir ?? '~/.config/etherpk'}, or any keychain entry named etherpk-mcp: they are credentials that open the whole account, not notes.`,
                'Concept names are case-insensitive. Protected documents are not shown here: no list, search, backlink, task or graph answer names one, and a read of one answers not_found. graph_info says how many there are. A write onto a protected document\'s name is refused with protected_document - tell the user to make that change in EtherPK.',
                'A block is a line that starts with "- ", nested by two spaces. Tasks are "- [ ]" / "- [x]" with task tags (#P1 #P2 #P3, #W #D #C, #D-YYYY-MM-DD due, #S-YYYY-MM-DD scheduled) right after the checkbox. A task tag written later in the task\'s line counts too, so put one that is only a word of the task in backticks. A free tag such as #bug or #needs-review (letters, digits and single hyphens) is the user\'s own label and can go anywhere in a task\'s text; write task tags first.',
                'Flashcards: a block with [[Flashcard]] on its first line is a Flashcard the user reviews in EtherPK, and the blocks nested under it are its answer. A Flashcard with a ==highlight== in its first line hides each highlight in turn, and shows the blocks nested under it with the hidden words. EtherPK keeps each person\'s reviews outside the documents, where these tools cannot read them, so never write review dates or scores into a document.',
                'Mind maps: a page whose frontmatter says mindmap: true is a mind map the user draws in EtherPK. Each block is a node, and the blocks nested under a block are its child nodes, so read and write the page as any outline. The first line of a block may end with an id the map names the node by: a space, ^ and five lowercase letters or digits, as in "- Beans ^k3j9a". Keep the id at the end of that line when you edit the line, and never copy the id onto another block. The page ends with a fenced block marked mindmap.map, with no indent, which holds positions, connectors, pen lines, colours and icons, one record a line. Never edit, reorder or delete a line that is in the mindmap.map block. Write new blocks above the mindmap.map block, where append_document puts them, and write nothing below the mindmap.map block. To colour a node, give it an icon or connect two nodes, add a line just above the closing line of the mindmap.map block: - {fill: k3j9a, v: 1, colour: "#6ee7b7"}, - {icon: k3j9a, v: 1, name: database} or - {link: e4h8s, v: 1, from: k3j9a, to: w9x3f}, the link with an id of its own. A node with no id gets one first, at the end of its block\'s first line: five lowercase letters or digits, the first a letter, used nowhere else on the page. Write no other kind of line. https://docs.etherpk.com/mind-map-format specifies the records and the icon names.',
                'read_document returns a document\'s body as text and its frontmatter block as data (the "frontmatter" object) - the block is never in the text, so line numbers from search, backlinks and tasks match the text. Set frontmatter keys with set_frontmatter (public, publications, date, author, description and any other key) - a document\'s title and aliases and a publication page\'s definition are not frontmatter here and have tools of their own.',
                'Edit with edit_document (an exact, unique old→new replacement) or append_document - read first, then edit, and never paste a whole page back.',
                'To rename a page or concept use plan_rename then rename, never a frontmatter edit: rename carries scoped concepts ("[[Old]] Notes") along and by default rewrites every [[Old]] link in the graph to the new name (strategy "rewrite") - strategy "alias" keeps the old name resolving instead. A rename onto a name that is taken merges two documents and needs confirm_merge: true. References inside protected documents cannot be seen or rewritten, and a protected page under the old name moves with it without being named.',
                'search has two kinds of matching: mode "text" (default) matches words and quoted phrases, and mode "semantic" finds passages about what a question or description means even when no words match. Use semantic for questions and descriptions, text for names, identifiers and exact phrases. "hybrid" returns both groups. When you answer from a search result, cite the document and where in it (its breadcrumb or lines). Semantic mode needs a one-time "semantic setup" on this device - if it is not set up, search says so and names the command.',
                'graph_insights says what the links show across the whole graph (the most-linked concepts, pages many documents ask for that do not exist yet, pages linked to nothing, groups of related concepts and the concepts bridging them), and graph_path finds how two concepts are connected. Use them to answer questions about the shape of the graph, or to suggest pages to write or link.',
                'Start with graph_info to see what you are connected to. read_documents reads several documents in one call. tasks lists tasks and set_task changes one (status, priority, due and scheduled dates) by document and line.',
                'An agent instruction is how a person hands you one task: a few lines naming the graph, the task\'s words and a task reference, etherpk:/graph/sync/<graph id>/d/<document>#task=<line>-<fingerprint> (etherpk:/graph/folder/<folder name>/d/… for a graph folder; an earlier version wrote etherpk:/g/<graph>/d/…, which is still read). The reference is not a web address: never fetch it. Pass the whole text to read_task for the task and its detail, to set_task (as reference) to change it, and to add_task_note to write what you did as a task comment (a block under the "- Comments" block nested directly under the task). Leave its status as it is unless the user asks you to change it. Tasks nested under a task are its subtasks: read_task lists them in subtasks, and you may tick off or change each one with set_task as you work through it, using its reference. A Kanban board shows a subtask only through its parent\'s card when the parent is on the same board. The detail can hold images and files (its assets list): read each with read_asset and look at it before you start, as it is part of the task. A reference finds the task after lines are added above it or its tags change; if its words were edited, or the edit has not reached this device yet, it answers task_not_found, and you should ask the user for a fresh one.',
                'An agent instruction can also hand you a whole lane of a Kanban board, to work through every task in the lane or to triage them: a few lines naming the graph, the board and the lane, and a lane reference, etherpk:/graph/sync/<graph id>/k/<concept>#lane=<status> (ending /kanban#lane=<status> for the Graph Kanban, which holds every task in the graph). It is not a web address either. Pass the whole text to tasks as reference to list the lane\'s tasks as the board shows them now; each comes with its own task reference for read_task, set_task and add_task_note.',
                'Publishing: list_publications shows the publications this graph defines (a publication is a page whose frontmatter defines it - its outline is the site navigation) and the public documents none takes. A document is on a site when its frontmatter has public: true and names the publication in publications. create_publication and update_publication change the settings, and publish writes the site into the publish folder the user set for it on this machine with the etherpk-mcp publish command (the tool cannot choose a folder) and returns the report. publish with dryRun: true renders and reports without writing and needs no folder: run it after editing a publication\'s pages and fix what it names. Diagrams need a browser the user installs once with "diagrams setup".',
                "Themes: a publication's look is a theme - Mustache templates, a stylesheet, a script and a manifest. list_themes shows the bundled ones (read-only) and the graph's own. read_theme writes a theme's files to a folder on this machine to read and edit. customise_publication_theme copies a publication's bundled theme into the graph and points the publication at the copy (create_theme copies any theme). write_theme_file, delete_theme_file and import_theme_folder change a graph theme. preview_theme renders a theme to a folder (with screenshots when a browser is set up) to check before publish. For a snippet such as an analytics script, an include slot (update_publication includes, e.g. head) filled by a page may be lighter than a theme copy.",
                'Images and files are assets: upload_asset adds a file from this machine and returns the markdown to paste into a document. To put an image in a drawing, add a line to its excalidraw.drawing fence with the reference, width and height upload_asset returns: {"type":"image","customData":{"asset":"<reference>"},"x":0,"y":0,"width":<width>,"height":<height>}. A shape added after it draws above it. Add lines only, and never edit or reorder the lines there. read_asset writes an asset to a local file you can open, and list_assets shows every file the graph holds, with the documents you can read that reference each. A file marked unused is referenced by no document you can read: a protected document or a quick note may still use it, so never tell the user it can be deleted. read_asset, read_theme and preview_theme write under the graph\'s downloads directory and return the path - name a folder relative to that directory, never elsewhere.',
                'Apps: a fenced block marked app holds the body of an HTML document (markup, <style>, <script>) that EtherPK runs as a small app where the block is, such as a calculator, a quiz or a chart, and that a published site runs too. EtherPK writes the doctype and head around the block, so leave them out, and give the app a <title> to name the app. It runs in a frame with no network, no storage and no way to read the graph: it loads nothing from a web address, using localStorage throws, and nothing it holds survives the app starting again, so it carries everything it needs, and data a person wants kept goes in the block as text. The frame is 80 to 2000 pixels tall and follows the height of the app\'s content, but stops after 8 changes in 10 seconds, so give an app that is tall or changes height as it is used a height of its own with <meta name="etherpk:height" content="480">. For colours use the CSS variables --app-background, --app-text, --app-muted, --app-border and --app-accent, not prefers-color-scheme, which follows the device rather than the page. To use a library, add a single-file ES module build of it with upload_asset and name it in an import map inside the block, by the reference upload_asset returns: <script type="importmap">{ "imports": { "<name>": "<reference>" } }</script>. An https address there is not fetched: the app waits until a person keeps a copy in EtherPK. Before you hand an app over, save the block to a file on this device and run npx @appsoftwareltd/etherpk-mcp app check <file>, which runs it as EtherPK does and says what fails. The full rules: https://docs.etherpk.com/interactive-apps.',
                'On a synced graph, your first edit to a document in a session keeps a version of it first. list_versions and read_version show a document\'s earlier versions. You cannot restore one: a person restores a version, or a deleted document or file, in EtherPK.',
                'The documents are in the EtherPK Format, version 4, specified at https://docs.etherpk.com/etherpk-format. The user documentation is at https://docs.etherpk.com.',
            ].join('\n'),
        },
    )

    server.registerTool(
        'list_documents',
        {
            title: 'List documents',
            description: `Every page and journal entry in the graph with its aliases, protected documents left out. from / to narrow to the journal entries of a range of days. Paged, at most ${LIST_PAGE_LIMIT} per call.`,
            inputSchema: {
                kind: z.enum(['page', 'journal']).optional().describe('Only pages, or only journal entries.'),
                from: z.string().optional().describe('Journal entries on or after this day (YYYY-MM-DD) - implies kind journal.'),
                to: z.string().optional().describe('Journal entries on or before this day (YYYY-MM-DD) - implies kind journal.'),
                offset,
                limit: z.number().int().positive().max(LIST_PAGE_LIMIT).optional(),
            },
        },
        async (args) => run((graph) => listDocuments(graph, args)),
    )

    server.registerTool(
        'read_document',
        {
            title: 'Read a document',
            description: `One document: its body as "text" (the markdown after any frontmatter block) and its frontmatter as the "frontmatter" object, minus title and aliases (its identity) and any publication definition. A protected document answers not_found, as a name nothing has. A body longer than ${READ_TEXT_CAP.toLocaleString('en-GB')} characters comes in parts: an answer cut short says truncated: true and gives nextOffset - read again with offset set to it for the next part, until truncated is false. startLine is the line the text starts on, so line numbers from search and tasks still apply.`,
            inputSchema: { concept, offset: readOffset },
        },
        async (args) => run((graph) => readDocument(graph, args.concept, { offset: args.offset })),
    )

    server.registerTool(
        'list_versions',
        {
            title: 'List a document\'s versions',
            description: 'A synced document\'s earlier versions, newest first, each with when it was made and what made it ("Edited", "Before a rename", "Before an agent\'s edit"), and how many days the graph keeps them. Your first edit to a document in a session is preceded by a version of it. You cannot restore a version: tell the person, who restores it from the document\'s Version history in EtherPK.',
            inputSchema: { concept },
        },
        async (args) => run((graph) => listVersions(graph, args.concept)),
    )

    server.registerTool(
        'read_version',
        {
            title: 'Read a document version',
            description: 'The whole text a synced document held at one earlier version (list_versions names them), frontmatter included, and the name it had then. A long text comes in parts, as read_document gives them: truncated: true with nextOffset to pass as offset. Read-only: a person restores a version in EtherPK.',
            inputSchema: { concept, version: z.string().uuid().describe('A version id from list_versions.'), offset: readOffset },
        },
        async (args) => run((graph) => readVersion(graph, args.concept, args.version, { offset: args.offset })),
    )

    server.registerTool(
        'read_documents',
        {
            title: 'Read several documents',
            description: `Up to ${READ_MANY_LIMIT} documents in one call, each as read_document returns it. A protected or unknown document is reported in its place as not_found rather than failing the call. Long texts are cut and marked truncated, with the nextOffset to read the rest from with read_document.`,
            inputSchema: { concepts: z.array(concept).min(1).max(READ_MANY_LIMIT) },
        },
        async (args) => run((graph) => readDocuments(graph, args)),
    )

    server.registerTool(
        'search',
        {
            title: 'Search',
            description: `Search every unprotected document. mode "text" (default): words match by prefix, "quoted phrases" match exactly, and a word or "phrase" after a minus (-word) leaves out the blocks that contain it; minus words alone are refused, so add a word to search for. Documents come most-matches-first with the matching lines. In text mode a term key:value is a property filter on the documents' frontmatter when some document has that key, and keys and values ignore case (key:"two words", -key:value excludes, key:* means the key is set, key:va* matches the start of a value, publication.id:docs reaches a nested key, title: and aliases: match the document's names). Filters alone list every matching document with the values they matched and no hits. mode "semantic": the passages closest in MEANING to the query, best first, each with its text, a similarity 0..1 and where it is (concept, breadcrumb of headings and parent blocks, start and end line) - finds a note that says "self-assessment is due 31 January" for "tax deadline". Line numbers are 0-based in every mode. Passage text is the note's own words with each block's "- " and [[ ]] stripped: quote and cite it, but anchor edit_document on text from read_document. Use semantic for questions and descriptions, text for names, identifiers and exact phrases. mode "hybrid" returns both as separate groups. Semantic results carry complete: false while this device is still embedding the graph (rerun later for more). If semantic mode answers error semantic_unavailable, it is not set up on this device: tell the user the command in the message. At most ${SEARCH_PAGE_LIMIT} documents per call.`,
            inputSchema: {
                query: z.string().min(1),
                mode: z.enum(['text', 'semantic', 'hybrid']).optional().describe('text (default), semantic, or hybrid.'),
                offset,
                limit: z.number().int().positive().max(SEARCH_PAGE_LIMIT).optional(),
            },
        },
        async (args) => run((graph) => search(graph, args)),
    )

    server.registerTool(
        'backlinks',
        {
            title: 'Backlinks',
            description:
                'Every document that links to a concept with [[Concept]], with the linking block or paragraph, and every document scoped by it (a title such as "[[Concept]] Notes" is a reference of kind "title"). Aliases are pooled: linking an alias counts. Protected documents are never sources, and a protected document\'s name answers no sources.',
            inputSchema: { concept },
        },
        async (args) => run((graph) => backlinks(graph, args.concept)),
    )

    const journals = z.boolean().optional().describe('Count journal entries as part of the graph (default true).')
    server.registerTool(
        'graph_insights',
        {
            title: 'Graph insights',
            description: `What the whole graph's links show, as the Graph View lists it. hubs: the concepts linked from the most documents. pageless: concepts many documents mention that have no page yet (pages worth writing). isolated: pages with no wikilinks in or out (pages to connect). clusters: groups of concepts that link to one another more than to the rest, named after their biggest hub, with their best-known members. bridges: concepts carrying the links between two clusters, with the two they join. Protected documents are left out of every list and of the picture, with the links in and out of them. shown counts the concepts and lines the clusters and bridges were found in. Hubs, pageless and isolated always count every document. At most ${INSIGHTS_LIST_LIMIT} rows per list (default 15).`,
            inputSchema: {
                limit: z.number().int().positive().max(INSIGHTS_LIST_LIMIT).optional(),
                journals,
                pageless: z
                    .enum(['all', 'mentioned-twice', 'none'])
                    .optional()
                    .describe('Which pageless concepts the clusters and bridges consider: those two or more documents mention (default), all, or none.'),
            },
        },
        async (args) => run((graph) => graphInsights(graph, args)),
    )

    server.registerTool(
        'graph_path',
        {
            title: 'Graph path',
            description:
                'The fewest wikilink steps between two concepts, in either direction, as the list of concepts passed through; path is null when nothing joins them. Answers "how is this connected to that?". A path never passes through a protected document, and one as an end answers not_found.',
            inputSchema: { from: concept, to: concept, journals },
        },
        async (args) => run((graph) => graphPath(graph, args)),
    )

    server.registerTool(
        'tasks',
        {
            title: 'Tasks',
            description: `Tasks (blocks that start with "- [ ]") across the graph with their tags, and freeTags: the person's own #words anywhere in a task's text (#bug), which carry no status. Defaults to every unfinished task. A concept filter matches tasks written on that page or on a page named for it ("[[Concept]] Notes"), linking it, or nested under a block or heading that links it. A task nested under another lists its parentTask (its text and line), and subtasks counts the tasks nested under each one (done of total; cancelled counts as done, archived is left out). board: true lists what a Kanban board shows: a task whose parent task is also on the board is left out, as you reach it through its parent with read_task. A lane reference (a Kanban lane the user copied) in reference lists that lane's tasks as the board shows them: it sets the concept and status, so pass it without concept or statuses; errors invalid_argument (not a lane reference) and other_graph (the lane is in another graph). At most ${TASK_PAGE_LIMIT} per call.`,
            inputSchema: {
                reference: z.string().min(1).optional().describe('The agent instruction for a lane as the user gave it: the whole text, or its etherpk: lane reference alone. In place of concept and statuses.'),
                concept: concept.optional(),
                statuses: z.array(z.enum(['open', 'doing', 'waiting', 'test', 'done', 'cancelled', 'archived'])).optional(),
                priorities: z.array(z.union([z.literal(1), z.literal(2), z.literal(3), z.literal('none')])).optional(),
                due: z.enum(['any', 'overdue', 'today', 'next7']).optional(),
                board: z.boolean().optional().describe('List as a Kanban board shows them: without a task whose parent task is also on the board.'),
                offset,
                limit: z.number().int().positive().max(TASK_PAGE_LIMIT).optional(),
            },
        },
        async (args) => run((graph) => tasks(graph, args)),
    )

    server.registerTool(
        'read_task',
        {
            title: 'Read a task',
            description: 'The task a task reference names: its text, status, priority, due and scheduled days, its free tags, its document and current 0-based line, its breadcrumb (the headings and blocks above it), its detail (its continuation lines and everything nested under the task), foundBy (at_line, moved or other_document), its current reference, assets: the images and files the task and its detail show, to read with read_asset, comments: the task comments, each the text of one block under the "Comments" block nested directly under the task (they are in its detail too), and subtasks: every task nested under it at any depth, each with its text, status, line, depth and a reference for set_task, read_task and add_task_note. Errors: task_not_found (its words were edited or it was deleted), task_ambiguous (two tasks have its words; the message names them), other_graph (the reference is from another graph).',
            inputSchema: { reference: z.string().min(1).describe('The agent instruction as the user gave it: the whole text, or its etherpk: reference alone.') },
        },
        async (args) => run((graph) => readTask(graph, args)),
    )

    server.registerTool(
        'add_task_note',
        {
            title: 'Add a comment to a task',
            description: 'Add a task comment to the task a task reference names: a block under the task\'s "Comments" block, after the comments already there. A "- Comments" block is started as the task\'s last child when it has none. A line of text becomes one block, and blocks are nested as written. Use it to record what you did about the task. To write a comment by hand instead, add a block under "- Comments" nested directly under the task. Refuses as read_task does when the reference finds no single task.',
            inputSchema: {
                reference: z.string().min(1).describe('The agent instruction as the user gave it, or its etherpk: reference.'),
                text: z.string().min(1).describe('Markdown: a line, or blocks written with "- ".'),
            },
        },
        async (args) => run((graph) => addTaskNote(graph, args)),
    )

    server.registerTool(
        'set_task',
        {
            title: 'Set a task',
            description: 'Change one task, named by a task reference or by document and 0-based line (as tasks and read_document count lines): its status (open, doing, waiting, test, done, cancelled, archived - exclusive; done, cancelled and archived tick the task), priority (1, 2, 3 or null), due and scheduled days (YYYY-MM-DD or null). By line, pass expect with the task\'s text from tasks - if the line no longer holds that task the change is refused with error "task_moved" and nothing is edited. A reference finds the task wherever it is now. As in the app, status done also ticks every task nested under it, archived archives every task nested under it, and open, doing, waiting or test on a ticked task unticks them (a cancelled or archived one stays ticked); nested in the result lists each line changed.',
            inputSchema: {
                reference: z.string().min(1).optional().describe('A task reference, in place of concept, line and expect.'),
                concept: concept.optional(),
                line: z.number().int().nonnegative().optional(),
                changes: z.object({
                    status: z.enum(['open', 'doing', 'waiting', 'test', 'done', 'cancelled', 'archived']).optional(),
                    priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.null()]).optional(),
                    due: z.string().nullable().optional(),
                    scheduled: z.string().nullable().optional(),
                }),
                expect: z.string().optional().describe('The task text as tasks returned it.'),
            },
        },
        async (args) => run((graph) => setTask(graph, args)),
    )

    server.registerTool(
        'edit_document',
        {
            title: 'Edit a document',
            description: 'Replace one exact occurrence of "old" with "new" in a document. "old" must appear exactly once (include surrounding lines to disambiguate). Write "new" indented as it should stand in the page: its blocks are put on the two-space grid under the lines above it. The change is applied as one edit, so on a synced graph it merges with anyone typing elsewhere in the page, and on a folder it is in the file when this returns. Refused on a protected document.',
            inputSchema: {
                concept,
                old: z.string().min(1).describe('The exact text to replace, as read_document returned it.'),
                new: z.string().describe('The replacement text. Empty deletes the old text.'),
            },
        },
        async (args) => run((graph) => editDocument(graph, args)),
    )

    server.registerTool(
        'append_document',
        {
            title: 'Append to a document',
            description: 'Add text at the end of a page or a journal entry, on a new line. On a mind map, the text goes above the mindmap.map block, which stays last on the page. A journal day that has no entry yet is created ("today" is accepted). A page that does not exist is not created: use create_page. With template, a Template\'s body is added first, its variables ({{date}}, {{title}}, ...) filled in for this document; a journal day takes its own date. The graph\'s Journal Template is never added on its own.',
            inputSchema: {
                concept,
                text: z.string().min(1).optional(),
                template: z.string().min(1).optional().describe('The name of a Template: a page whose frontmatter says template: true. Search for template:true to list them.'),
            },
        },
        async (args) => run((graph) => appendDocument(graph, args)),
    )

    server.registerTool(
        'create_page',
        {
            title: 'Create a page',
            description: 'Create a new page with the given title, optional markdown body and optional frontmatter (the same keys and rules as set_frontmatter). With template, the page starts with that Template\'s body, its variables ({{date}}, {{title}}, ...) filled in for the new page, then the text. Refuses a title that already names a page or an alias (protected_document when that page is protected), or that is a calendar day (use append_document for journal entries).',
            inputSchema: {
                title: z.string().min(1),
                text: z.string().optional(),
                template: z.string().min(1).optional().describe('The name of a Template: a page whose frontmatter says template: true. Search for template:true to list them.'),
                frontmatter: z.record(z.string(), frontmatterValue).optional().describe('Frontmatter keys for the new page, e.g. {"public": true, "publications": ["blog"], "date": "2026-01-31"}.'),
            },
        },
        async (args) => run((graph) => createPage(graph, args)),
    )

    server.registerTool(
        'plan_rename',
        {
            title: 'Plan a rename',
            description: 'What renaming a page or concept would do, before anything changes: the scoped concepts carried along (cascade), the documents whose links would be rewritten (referencingDocuments, by name - read or backlinks any of them), any merge (the new name is already a document\'s name or alias, so the two would be joined), the aliases that name it as a scope and would be rewritten with it (aliases: the document, the alias and its new form), a refusal if the rename is not allowed, and how many protected documents exist whose references cannot be seen (protectedDocuments, a count). Protected documents are never named in the plan. A protected page as either name is refused with protected_document. Journal entries cannot be renamed.',
            inputSchema: {
                from: z.string().min(1).describe('The current name: a page title or a concept that only links name.'),
                to: z.string().min(1).describe('The new name.'),
            },
        },
        async (args) => run((graph) => planRename(graph, args)),
    )

    server.registerTool(
        'rename',
        {
            title: 'Rename',
            description: 'Rename a page or concept. Its page (if any) and every scoped concept beneath it ("[[Old]] Notes" becomes "[[New]] Notes") move with it, and so does any alias that names it as a scope ("[[Old]] lab" on another page becomes "[[New]] lab"; with strategy "alias" the old alias is kept and the new form added). Refused if such an alias would become a name another document already has. strategy "rewrite" (default) rewrites every [[Old]] link in the graph to the new name. "alias" keeps the old name as an alias so existing links keep resolving. If the new name is already taken the two documents would merge, which is irreversible: refused with error "merge_requires_confirmation" unless confirm_merge is true. Refused with "unconfirmed_documents" if a document it must read has not finished syncing to this device (nothing changes - try again). Call plan_rename first to see what will happen.',
            inputSchema: {
                from: z.string().min(1),
                to: z.string().min(1),
                strategy: z.enum(['rewrite', 'alias']).optional().describe('rewrite (default) or alias.'),
                confirm_merge: z.boolean().optional().describe('Allow the rename to merge into an existing document.'),
            },
        },
        async (args) => run((graph) => rename(graph, args)),
    )

    server.registerTool(
        'set_aliases',
        {
            title: 'Set aliases',
            description: 'Replace a document\'s aliases: other names it answers to in [[wikilinks]], Search and on a published site. The list you pass is the complete list, and it is shown in the document\'s frontmatter, in a block added if there is none. A name that is already another document\'s title or alias is refused with error "name_taken".',
            inputSchema: {
                concept,
                aliases: z.array(z.string()).describe('Every alias the document should have - an empty list removes them all.'),
            },
        },
        async (args) => run((graph) => setAliases(graph, args)),
    )

    server.registerTool(
        'set_frontmatter',
        {
            title: 'Set frontmatter',
            description: 'Set keys of a document\'s frontmatter block, adding the block if there is none. A merge patch: the keys you name are set, null removes a key, every other key keeps its value. "public" (true/false) and "publications" (a list of publication ids: lower-case letters, digits and hyphens) decide what is published, and are validated. Refuses "title", "aliases" and "publication" with error "identity_key" (use rename, set_aliases and the publication tools), and a protected document. Returns the resulting frontmatter.',
            inputSchema: {
                concept,
                patch: z.record(z.string(), frontmatterValue).describe('Keys to set - null removes a key. Example: {"public": true, "publications": ["blog"], "date": "2026-01-31", "draft": null}.'),
            },
        },
        async (args) => run((graph) => setFrontmatter(graph, args)),
    )

    server.registerTool(
        'upload_asset',
        {
            title: 'Upload an asset',
            description: 'Add a file on this machine (an image, a PDF, any file) to the graph as an asset. Returns the reference, an image\'s width and height in pixels, and the markdown to paste into a document (an image tag for an image, a link otherwise). Bytes the graph already holds are not stored twice: the result then says reused: true and points at the existing asset. The file is stored as it is, without image optimisation. Refused with error "invalid_argument" for a folder, a file over 100 MiB, a hidden file or one in a hidden folder (.ssh, .env), and the Headless Client\'s own config and cache. Refused with error "asset_refused" when the server declines it on a quota.',
            inputSchema: {
                path: z.string().min(1).describe('Absolute path of an ordinary file on this machine.'),
                name: z.string().min(1).optional().describe('The name to store it under - the file\'s own name by default.'),
            },
        },
        async (args) => run((graph) => uploadAsset(graph, args)),
    )

    server.registerTool(
        'read_asset',
        {
            title: 'Read an asset',
            description: 'Write an asset\'s bytes to a file on this machine and return the path, with an image\'s width and height in pixels, so you can open or view it. Pass the reference as a document or list_assets shows it ("../assets/<name>") or the name alone. Any file the graph holds can be read, whether or not a document references it; "documents" names the ones you can read that do. Error "asset_not_found" when the graph does not hold it. The file is written under the graph\'s downloads directory, named after the asset, and never over an existing file.',
            inputSchema: {
                reference: z.string().min(1).describe('The asset as a document or read_task shows it ("../assets/<name>"), or its name alone.'),
                out_dir: z.string().min(1).optional().describe('A folder under the graph\'s downloads directory, relative to it - the downloads directory itself by default. A folder outside it is refused.'),
            },
        },
        async (args) => run((graph) => readAsset(graph, args)),
    )

    server.registerTool(
        'list_assets',
        {
            title: 'List assets',
            description: 'Every file the graph holds, or with concept the files one document references: each with its reference, name, type, kind (image, pdf, ebook, video, audio or other), size and the time it was added where known, and the documents you can read that reference it. A file with "unused": true is referenced by no document you can read. A protected document or a quick note may still use it, and neither is read here, so "unused" never means the file can be deleted. "incomplete" is set when the files of the graph could not be listed, and the answer then holds referenced files only.',
            inputSchema: {
                concept: concept.optional(),
            },
        },
        async (args) => run((graph) => listAssets(graph, args)),
    )

    const host = { env: process.env, cmd: info.cmd }

    server.registerTool(
        'list_publications',
        {
            title: 'List publications',
            description: 'The publications this graph defines - id, name, the page that defines each, kind (docs or blog), selection (named: documents that list it in publications, all-public: every public document), home, url, theme, include slots, and the publish folder set for it on this machine (null when none) - with any issues in their pages and the public documents no publication takes.',
            inputSchema: {},
        },
        async () => run((graph) => listPublications(graph, host)),
    )

    server.registerTool(
        'create_publication',
        {
            title: 'Create a publication',
            description: 'Create a publication: a page titled with its name whose frontmatter defines it and whose outline (blocks holding [[wikilinks]]) is the site navigation. id defaults to a slug of the title. kind is docs (default) or blog. selection is named (default: a document joins by listing the id in its publications) or all-public. theme is a bundled theme name (etherpk-docs, etherpk-blog), a theme in the graph, or a url.',
            inputSchema: {
                title: z.string().min(1),
                id: z.string().min(1).optional(),
                kind: z.enum(['docs', 'blog']).optional(),
                selection: z.enum(['named', 'all-public']).optional(),
                home: z.string().min(1).optional().describe('The page whose content is the front page - absent, an index is generated.'),
                url: z.string().min(1).optional().describe('Where the site will be deployed, for its feed, sitemap and llms.txt.'),
                theme: z.string().min(1).optional(),
            },
        },
        async (args) => run((graph) => createPublication(graph, args, host)),
    )

    server.registerTool(
        'update_publication',
        {
            title: 'Update a publication',
            description: 'Change a publication\'s settings on its page. Each change is optional - null removes a field (back to its default) or clears an include slot. includes maps a theme\'s slot name (head, logo, header, footer, before, after, scripts, styles, or one the theme adds) to the page that fills it - that page must be public and in the publication.',
            inputSchema: {
                id: z.string().min(1),
                changes: z.object({
                    kind: z.enum(['docs', 'blog']).nullable().optional(),
                    selection: z.enum(['named', 'all-public']).nullable().optional(),
                    home: z.string().nullable().optional(),
                    url: z.string().nullable().optional(),
                    theme: z.string().nullable().optional(),
                    recent: z.number().int().nonnegative().nullable().optional().describe('Posts on a blog\'s front page - null for the default (10).'),
                    includes: z.record(z.string(), z.string().nullable()).optional(),
                }),
            },
        },
        async (args) => run((graph) => updatePublication(graph, args, host)),
    )

    server.registerTool(
        'publish',
        {
            title: 'Publish',
            description: 'Render a publication to its publish folder on this machine and return the report: what was included and why documents were left out, the redirects written for the aliases of published pages, missing links, assets, warnings. The folder is the one the user set with "etherpk-mcp publish --publication <id> --out <dir>" (error "no_publish_folder" until then - the tool never chooses a folder), and a folder that is the graph\'s own folder, inside it or holding it is refused (error "publish_folder_overlaps_graph"). With dryRun: true it renders and reports but writes nothing and needs no folder: use it to check a publication after editing its pages, and fix what the report names. Pages with Mermaid diagrams or maps need the browser from "diagrams setup" (error "chromium_unavailable"), for a dry run too. The report is this result, trimmed to counts and first entries - nothing of it is written into the folder, so the site never names the documents it leaves out. Publishing writes files - it does not deploy them.',
            inputSchema: {
                id: z.string().min(1),
                dryRun: z.boolean().optional().describe('Render and report without writing anything. No publish folder needed.'),
            },
        },
        async (args) => run((graph) => publish(graph, args, host)),
    )

    server.registerTool(
        'list_themes',
        {
            title: 'List themes',
            description: "Every theme a publication here can use: the bundled ones (etherpk-docs and etherpk-blog, read-only, with their files and manifest) and the graph's own (editable, with id, name, origin, files, manifest, validation errors, and which publications use each).",
            inputSchema: {},
        },
        async () => run((graph) => listThemes(graph)),
    )

    server.registerTool(
        'read_theme',
        {
            title: 'Read a theme',
            description: "Write a theme's files (theme.json, layouts/, partials/, assets/) to a folder on this machine and return the path and file list, so you can read and edit them with your own tools. ref is a graph theme id, a bundled theme name or a url. Editing the folder changes nothing until write_theme_file or import_theme_folder brings it back. A bundled or url theme cannot be edited in place at all (create_theme copies it).",
            inputSchema: {
                ref: z.string().min(1),
                out_dir: z.string().min(1).optional().describe("A folder under the graph's downloads directory, relative to it - themes/<ref> there by default. A folder outside it is refused."),
            },
        },
        async (args) => run((graph) => readTheme(graph, args)),
    )

    server.registerTool(
        'read_theme_file',
        {
            title: 'Read a theme file',
            description: 'One file of a theme, as text: theme.json, or a path under layouts/, partials/ or assets/.',
            inputSchema: { ref: z.string().min(1), path: z.string().min(1) },
        },
        async (args) => run((graph) => readThemeFile(graph, args)),
    )

    server.registerTool(
        'create_theme',
        {
            title: 'Create a theme',
            description: 'Copy a theme into the graph as one of its own, ready to edit: from a bundled theme name, a url, or another theme in the graph. Returns the new theme - point a publication at it with update_publication (theme: <id>).',
            inputSchema: {
                from: z.string().min(1),
                id: z.string().min(1).optional().describe('Lower-case letters, digits and hyphens - from the source by default.'),
                name: z.string().min(1).optional(),
            },
        },
        async (args) => run((graph) => createTheme(graph, args)),
    )

    server.registerTool(
        'customise_publication_theme',
        {
            title: "Customise a publication's theme",
            description: "Make a publication's theme editable: if it uses a bundled or url theme, copy that theme into the graph and point the publication at the copy. If it already uses a graph theme, return it. The step before editing the look of a published site.",
            inputSchema: {
                publication: z.string().min(1).describe('The publication id.'),
                id: z.string().min(1).optional().describe('The id for the copy - <publication>-theme by default.'),
                name: z.string().min(1).optional(),
            },
        },
        async (args) => run((graph) => customisePublicationTheme(graph, args)),
    )

    server.registerTool(
        'write_theme_file',
        {
            title: 'Write a theme file',
            description: 'Set one file of a graph theme (creating it if new): theme.json, or a path under layouts/, partials/ or assets/. The theme is validated afterwards and any problem returned as errors, so a broken manifest or a missing layouts/page.html is reported on the write, not on the next publish. Refused for a bundled theme with error "theme_not_editable".',
            inputSchema: { id: z.string().min(1), path: z.string().min(1), text: z.string() },
        },
        async (args) => run((graph) => writeThemeFile(graph, args)),
    )

    server.registerTool(
        'delete_theme_file',
        {
            title: 'Delete a theme file',
            description: 'Remove one file from a graph theme - the theme is validated afterwards and problems returned as errors.',
            inputSchema: { id: z.string().min(1), path: z.string().min(1) },
        },
        async (args) => run((graph) => deleteThemeFile(graph, args)),
    )

    server.registerTool(
        'import_theme_folder',
        {
            title: 'Import a theme folder',
            description: "Replace a graph theme's files with a folder's contents - the way back after editing what read_theme wrote. Files the folder no longer has are removed from the theme - the folder needs a theme.json at its top. dir is the folder read_theme returned, or another under the graph's downloads directory - a folder outside it is refused, and symbolic links in it are skipped. Validated afterwards.",
            inputSchema: { id: z.string().min(1), dir: z.string().min(1) },
        },
        async (args) => run((graph) => importThemeFolder(graph, args)),
    )

    server.registerTool(
        'delete_theme',
        {
            title: 'Delete a theme',
            description: "Remove a graph theme. Refused with error \"theme_in_use\" while a publication's saved settings name it - point the publication at another theme first.",
            inputSchema: { id: z.string().min(1) },
        },
        async (args) => run((graph) => deleteTheme(graph, args)),
    )

    server.registerTool(
        'preview_theme',
        {
            title: 'Preview a theme',
            description: "Render a theme to a folder on this machine and return where: a publication's real pages when a publication is given (with its own theme, or the theme named), or a sample site covering every construct when only a theme is given. Open the HTML to check markup and styles. With screenshots: true and a browser set up (diagrams setup or ETHERPK_CHROMIUM), the front page and one content page are photographed at desktop and phone widths as PNGs you can view. A preview is scratch, not the publish folder. The page loads nothing from the network while it is photographed. out_dir is a folder under the graph's downloads directory (previews/<name> there by default) - a folder outside it is refused.",
            inputSchema: {
                theme: z.string().min(1).optional(),
                publication: z.string().min(1).optional(),
                out_dir: z.string().min(1).optional(),
                screenshots: z.boolean().optional(),
            },
        },
        async (args) => run((graph) => previewTheme(graph, args, host)),
    )

    server.registerTool(
        'graph_info',
        {
            title: 'Graph info',
            description: 'What you are connected to: the graph\'s name, whether it is a synced graph (on which server, and whether this device\'s copy is connected to it now: connection.state and since) or a folder, how many pages and journal entries it has and how many of them are protected (protected documents are counted here and shown nowhere else), the state of semantic search, whether assets are available, the publications with the publish folder set for each on this machine, and whether Mermaid diagrams can be drawn here.',
            inputSchema: {},
        },
        async () =>
            run(async (graph) => {
                // First, because it can wait, and the connection reported is the one after that wait.
                const publishing = await publishingInfo(graph, host)
                return { ...(await graphInfo(graph)), publishing }
            }),
    )

    return server
}
