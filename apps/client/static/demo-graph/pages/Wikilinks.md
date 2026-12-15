---
title: Wikilinks
---
In **EtherPK**, a **wikilink** is a page name wrapped in double square brackets, such as [[Plant]].

- **Name-based, not file-based:** Links point to a page's name or alias rather than a file path. You can link to a concept before its page exists—it appears with a dashed underline until you click it and type into the draft.
- **Case-insensitive:** [[Plant]] and [[plant]] point to the same page.
- **Simple syntax:** EtherPK does not use custom labels (`[[Plant|label]]`) or heading links (`[[Plant#label]]`). To reach a page by another name, add an **alias** in its frontmatter.
- **Backlinks:** Every wikilink automatically appears under **Backlinks** on the target page, showing which notes reference it.
- **Code blocks:** Wikilinks inside inline code or fenced code blocks are treated as plain text.

### Nested Wikilinks (Scoped Concepts)

You can place a wikilink inside another wikilink to create a **scoped concept** - a page that exists within the context of another concept.

- **Categorisation and clarity:** [[[[Plant]] Foods]] links to foods in the context of plants, which is a separate page from [[Plant]].
- **Scopes:** The inner link ([[Plant]]) is called a **scope**. It acts as an ordinary wikilink and does not need a page of its own.
- **Automatic connections:** A nested link keeps its inner brackets and automatically links to both the scoped concept and every scope inside it.
- **Unlimited depth:** You can nest scopes as deeply as needed, such as [[Tomato [[[[Plant]] Foods]]]].
- **Synced renaming:** Because the scope is part of the name, renaming a scope automatically renames the scoped concepts that use it.
- **Part-by-part interaction:** Right-clicking any part of a nested link lets you view backlinks, view tasks, or rename that specific part. Any part without a page gets its own dashed underline while existing parts remain solid.
