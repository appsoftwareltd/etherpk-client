## EtherPK Local Mirror: read only

This folder is a **Local Mirror** written by [EtherPK](https://etherpk.com), a personal knowledge
management app: a one-way copy of a synced graph, as plain Markdown files. The graph itself is
stored on a Sync Server, end-to-end encrypted. EtherPK writes this folder from that graph and never
copies a change from the folder back into the graph. `etherpk/mirror.json` names the graph
(`graphName`) and holds its id.

**Do not edit, add, rename or delete files here.** Each time the mirror runs, EtherPK puts each
document's file in `journals/` and `pages/` back to the graph's version and deletes Markdown files
there that are not documents of the graph. A change made in this folder is lost.

**To change the notes, change the synced graph.** An agent does that through the EtherPK Headless
Client, an MCP server that serves one synced graph and gives an agent tools to read, search, edit
and create its documents. If you have no EtherPK MCP server for this graph, stop and tell the user:
they connect you from the **Agents** tab of the graph's Settings in EtherPK. Do not work from this
folder instead.

**Reading is fine.** The files are in the EtherPK Format, described at
<https://docs.etherpk.com/etherpk-format>: journal entries in `journals/`, pages in `pages/`,
attachments in `assets/`, and the app's own files in `etherpk/`.

**An editable copy is made by import.** In EtherPK, **Import** on the Graphs page copies this folder
into a new graph, which the person can then edit. The import leaves this folder as it is.

While `etherpk/mirror.json` is in this folder, treat the folder as read only. When the person stops
mirroring, EtherPK removes that file, and the folder is then an ordinary graph folder: opening it in
EtherPK replaces this section with the one EtherPK writes into every graph folder. This section is
rewritten by EtherPK each time the mirror runs, so put your own notes **outside this section**,
above or below it.

### Further reading

- Local Mirrors: <https://docs.etherpk.com/keeping-a-local-copy-of-a-synced-graph>
- Agents and the Headless Client: <https://docs.etherpk.com/using-ai-agents-with-your-notes>
- This layout, as a reference: <https://docs.etherpk.com/graph-folder-layout>
