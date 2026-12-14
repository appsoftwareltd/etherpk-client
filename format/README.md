# EtherPK Format

The EtherPK Format is how EtherPK keeps a knowledge graph as plain files: a folder of
GitHub-flavoured Markdown documents, linked by `[[wikilinks]]`, that a person and a coding agent
can both read and write. Its specification is at <https://docs.etherpk.com/etherpk-format>.

This folder holds what a program needs to check that it reads the format as EtherPK does.

| Path | Contents |
| --- | --- |
| `example/` | A small graph folder: a journal entry, five pages and one image |
| `expected.json` | The names, links and tasks a reader gets from `example/` |
| `node-icon-names.txt` | The names an `icon` record of a mind map can carry, one to a line. <https://docs.etherpk.com/mind-map-format> specifies the records. |

The example covers a page named by its `title`, a page named by its file name, an alias, a scoped
concept, a link inside code, inline HTML with a link inside it and a task holding it, an app
block, tasks with priority, state and date tags, a task tag between two prices and one inside inline maths, a link and a Free Tag inside inline maths, subtasks, task comments, a flashcard, a cloze, and a mind map with a task whose block ends with written ids. The specification describes each field of `expected.json`.

EtherPK's own tests read `example/` with the code the app runs and compare what they get with
`expected.json`, in `apps/client/src/lib/storage/fs/format-example.test.ts`. The two files are for
version 4 of the format.

A name of `node-icon-names.txt` that a release has shipped is never removed or respelled, since
documents carry it. EtherPK's tests hold the list to the icons the app draws and to the list of the
last release, in `apps/client/src/lib/document/mind-map/icons/node-icons.test.ts`. The drawings themselves come from
Tabler Icons and Simple Icons, under the licences in `apps/client/THIRD-PARTY-NOTICES.md`.

## Licence

The specification, `example/` and `expected.json` are available under the [MIT License](LICENSE). So
are the two parts of this repository that people copy into folders of their own: the EtherPK section
of `AGENTS.md` (`apps/client/src/lib/storage/fs/agents-md-section.md`) and the agent skill's starter
folders (`skills/etherpk/assets/`).
