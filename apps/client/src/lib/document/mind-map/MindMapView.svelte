<script lang="ts">
    /**
     * The [[Mind Map]] View (the `mindmap` View kind, ADR 0238): a page's outline drawn as a tree of
     * boxes on a canvas. Every change it makes is written through one embedded editor on the page
     * (`node-range.ts`), the same editor a Node is typed in, so the map, the Node's words and the page's
     * tab share one undo history, and another device's edit shows as it lands.
     *
     * The map lays the tree out (`layout.ts`), pans and zooms with a mouse, a trackpad, a finger or
     * two, folds a branch (kept on this device), and edits the outline: Enter makes the next Node, Tab
     * a Node under, typing replaces a Node's words, Backspace deletes it with its branch. A Node
     * dragged stays where it is let go, over another Node or on empty canvas, as a `place` record of
     * the [[Mind Map Block]] (`map-records.ts`): a drag never moves it in the outline.
     *
     * The Node being typed in is the editor itself, drawn in the map's own space over the Node: it
     * zooms and pans with the map, and the Node's box follows its size.
     *
     * This file puts the map's parts together and holds what crosses them. Each part is a class of its
     * own, given the few things it needs of the others: the page (`map-page.svelte.ts`), the folds
     * (`map-folds.svelte.ts`), the canvas (`map-canvas.svelte.ts`), the selection and the editing
     * (`node-editing.svelte.ts`), the pen tools, the Connector tool, the uploads, the clipboard, the
     * gestures and the pointers that run them, the keys and the menus.
     */
    import { onDestroy, untrack } from "svelte";

    import type { ViewProps } from "#lib/layout/index.js";
    import { inkFor, paperFor } from "#lib/contrast-ink.js";
    import { offerCommandBarTools } from "#lib/surface/command-bar-tools.svelte.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { saveBlob } from "#lib/native/save-file.js";

    import { editorContext } from "../editor-context.svelte";
    import { openViewInPaneOf } from "../open-concept";
    import { frontmatterLineOffset, type RevealRequest, subscribeReveal, takeReveal } from "../reveal";
    import DocumentView from "../view/DocumentView.svelte";
    import { ClipboardActions } from "./clipboard-actions";
    import { type HeldLine, HeldLines, type LineAfter, LineKeys, lineThrough } from "./held-lines";
    import ConnectorBar from "./ConnectorBar.svelte";
    import ConnectorEnds from "./ConnectorEnds.svelte";
    import ConnectorLayer from "./ConnectorLayer.svelte";
    import { ConnectorTool } from "./connector-tool.svelte";
    import { MAX_MEDIA_WIDTH } from "./body-width";
    import { toView } from "./camera";
    import type { Box } from "./layout";
    import { MapCanvas } from "./map-canvas.svelte";
    import { mapFoldsKey, mapMemoryGraph, mapViewKey } from "./map-device-memory";
    import { MapFolds } from "./map-folds.svelte";
    import type { ViewPoint } from "./map-gesture";
    import { MapGestures } from "./map-gestures";
    import { nameable, removeInks, removeRecords, unmarkChanges } from "./map-records";
    import HeldBar from "./HeldBar.svelte";
    import IconPicker from "./IconPicker.svelte";
    import NodeIconMark from "./icons/NodeIconMark.svelte";
    import { NodeIconSet } from "./icons/node-icon-set.svelte";
    import { MapKeys } from "./map-keys";
    import { linkShape } from "./map-links";
    import { MapMenus } from "./map-menus";
    import MapMoreMenu from "./MapMoreMenu.svelte";
    import NodeBox from "./NodeBox.svelte";
    import MapNotices from "./MapNotices.svelte";
    import MapToolbar from "./MapToolbar.svelte";
    import { MapPage } from "./map-page.svelte";
    import { MapPointer, type PointerShown } from "./map-pointer";
    import { MapUploads } from "./map-uploads.svelte";
    import { MapViewMemory } from "./map-view-memory";
    import { printMap } from "./map-print";
    import NodeBar from "./NodeBar.svelte";
    import { NEW_NODE_NEEDS_SOMETHING, NodeEditing } from "./node-editing.svelte";
    import { toOpml } from "./opml";
    import { nodeEditRange } from "./node-range";
import { nodeKind } from "./node-tree";
    import PenLayer from "./PenLayer.svelte";
    import PenOptions from "./PenOptions.svelte";
    import PenSelection from "./PenSelection.svelte";
    import { byDepth, layerOf, lineDepth } from "./stacking";
    import { ownPinch } from "../view/own-pinch";
    import { type MapTool, PenTools } from "./pen-tools.svelte";

    const { view, panelId, visibility }: ViewProps = $props();
    const target = untrack(() => view.target);

    // ── The page ────────────────────────────────────────────────────────────────────────────

    const page: MapPage = new MapPage(target, {
        // Every line the map holds, followed through `change` to where it is in `next`, the page's text as it is now.
        follow(next, change) {
            if (change) followLines(lineThrough(change));
            nodes.followEditor(next);
        },
        written: () => nodes.written(),
    });
    onDestroy(() => page.destroy());
    const write = page.write;
    const range = nodeEditRange();
    /** The lines gestures hold from a press to its release: a Node being dragged, a Connector being drawn out of one. */
    const heldLines = new HeldLines();
    /** What each Node drawn is keyed by: its line's key, the same while the line is the same Node's. */
    const lineKeys = new LineKeys();

    /**
     * Every line the map holds, taken through a change of the page, whoever made it: the selected
     * Node, the Node a Connector starts from, a Node being dragged, the Nodes files are on their way
     * to and the Nodes the lasso holds. `after` gives the line each is on after the change. A line
     * that is gone is let go: its number is another Node's now.
     */
    function followLines(after: LineAfter): void {
        const through = (line: number | null) => (line === null ? null : after(line));
        nodes.followThrough(through);
        connectorTool.followThrough(through);
        heldLines.follow(after);
        lineKeys.follow(after);
        canvas.followSizes(after);
        if (canvas.drag) {
            const line = after(canvas.drag.line);
            canvas.drag = line === null ? null : { ...canvas.drag, line };
        }
        uploads.followThrough(through);
        pen.followNodes(after);
    }

    // ── Folds, the canvas, and the Node selected or typed in ────────────────────────────────

    // What this device keeps for the map is under the graph that is open as the View is made.
    const memoryGraph = mapMemoryGraph();
    const folds = new MapFolds(mapFoldsKey(memoryGraph, target), page);
    let mapElement = $state<HTMLDivElement>();

    const canvas: MapCanvas = new MapCanvas(
        {
            editing: () => nodes.editing,
            carried: () => {
                const live = pen.live;
                return !live || pen.nodes.size === 0 ? null : { nodes: pen.movedNodes, dx: live.dx, dy: live.dy };
            },
        },
        page,
        folds,
    );
    onDestroy(() => canvas.destroy());

    /** What the parts ask of the View itself, which crosses them: each takes the few of these it needs. */
    const host = {
        /** The keyboard goes to the map. */
        focusMap: () => mapElement?.focus(),
        /** The keyboard goes to the first button of the Node's bar, from the Node being typed in. */
        focusBar: () => mapElement?.querySelector<HTMLElement>('[data-testid="mind-map-node-actions"] button:not(:disabled)')?.focus(),
        nameable: canName,
        setTool,
        removeHeld,
        /** The map says what went wrong, at the canvas's foot. */
        say: (words: string) => (trouble = words),
        clipboardTarget,
        /** A line a gesture holds from its press to its release, followed with every line the map holds. */
        hold: (line: number) => heldLines.hold(line),
        release: (held: HeldLine) => heldLines.release(held),
        canvasPress: (from: ViewPoint) => gestures.canvasPress(from),
        /** The map panned by a drag of the canvas. */
        pan: (dx: number, dy: number) => {
            pointer.panning = true;
            canvas.pan(dx, dy);
        },
    };

    const nodes: NodeEditing = new NodeEditing(host, page, canvas, folds);

    // ── The icons Nodes carry ───────────────────────────────────────────────────────────────

    /** The table of icons, loaded when the map first has a Node with an icon, or when the icons are opened to choose from. */
    const iconSet = new NodeIconSet();
    $effect(() => {
        // The table is a part of the app fetched apart from the map, so asking for it is no derivation.
        if (page.icons.size > 0 || nodes.pickingIconOn !== null) untrack(() => iconSet.need());
    });
    /** How the Node on `line` is drawn when it carries an icon this build has. */
    const iconOf = (line: number) => iconSet.drawn(page.icons.get(line));

    // ── Pen Lines ───────────────────────────────────────────────────────────────────────────

    let livePath = $state<SVGPathElement>();
    const pen = new PenTools({
        toMap: (event) => canvas.toMap(canvas.onCanvas(canvas.local(event))),
        zoom: () => canvas.camera.zoom,
        boxes: () => canvas.boxes,
        tree: () => page.tree,
        inks: () => page.ink.inks,
        nameable: (line, say) => canName(line, say),
        write,
        livePath: () => livePath,
    });
    $effect(() => {
        // A line or a Node an undo or another device took away is no longer held by the lasso.
        const ids = new Set(page.ink.inks.map((each) => each.id));
        const byLine = page.tree.byLine;
        untrack(() => {
            pen.keepOnly(ids);
            pen.followNodes((line) => (byLine.has(line) ? line : null));
        });
    });

    /**
     * Whether the map can keep something for the Node on `line`: a place, a Connector, a Pen Line. It
     * cannot for a Node that is only a picture, a player or the start of a code block, whose bullet
     * can carry no id (`nameable`). The map then says so, and what to do.
     */
    function canName(line: number, say = false): boolean {
        const can = nameable(page.lines[line] ?? "");
        if (!can && say) trouble = "The map cannot keep a place or a connector for a node that holds only a picture, a player or code. Type some words in the node first.";
        return can;
    }

    /** The element a clipboard event was sent to: the element round a piece of text, where the browser names the text. */
    function sentTo(event: Event): Element | null {
        const target = event.target;
        return target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    }

    /**
     * Whether a copy, a cut or a paste was sent to the editor of a Node that is no longer typed in.
     * The browser's selection stays in the editor's text when the typing ends, and Firefox sends
     * these events to the selection. The editor is out of sight then, and must not act: a paste would
     * be written into the Node that was left.
     */
    function sentToIdleEditor(event: Event): boolean {
        const on = sentTo(event);
        return nodes.editing === null && on !== null && !!mapElement?.contains(on) && on.closest(".mm-editor") !== null;
    }

    /**
     * The element of this map that a copy, a cut or a paste is for, or null when the event is not
     * this map's. Chromium sends the event to the element with the keyboard. Firefox sends it to
     * the selection: the page's body when nothing is selected, or the editor of the Node last typed
     * in. Either way the event is then for whatever on this map has the keyboard.
     */
    function clipboardTarget(event: Event): Element | null {
        const target = sentTo(event);
        if (!mapElement || !target) return null;
        const active = document.activeElement;
        const keyboardOnMap = active !== null && mapElement.contains(active);
        if (sentToIdleEditor(event)) return keyboardOnMap ? mapElement : null;
        if (mapElement.contains(target)) return target;
        return (target === document.body || target === document.documentElement) && keyboardOnMap ? active : null;
    }

    /**
     * A copy, a cut or a paste heard before the element it was sent to hears it. One sent to the
     * editor of a Node no longer typed in stops here, whether or not the map acted on it.
     */
    function heardClipboard(event: ClipboardEvent, act: (event: ClipboardEvent) => void): void {
        act(event);
        if (!sentToIdleEditor(event)) return;
        event.preventDefault();
        event.stopPropagation();
    }

    function setTool(tool: MapTool): void {
        nodes.endEditing(false);
        nodes.pickingIconOn = null;
        if (tool !== "select") {
            nodes.picked = null;
            connectorTool.picked = null;
        }
        connectorTool.from = null;
        connectorTool.leave();
        pen.setTool(tool);
        mapElement?.focus();
    }

    /** The Pen Lines whose Node is gone are taken out of the block. */
    function removeLostInks(): void {
        const ids = page.ink.lost;
        write((now) => removeInks(now, ids));
    }

    /** What the lasso holds taken off the map as one step. */
    function removeHeld(): void {
        const held = pen.movedNodes;
        if (held.length === 0) return pen.removePicked();
        const inks = [...pen.picked];
        pen.letGo();
        nodes.deleteSaying(held, inks);
    }

    // ── Connectors ──────────────────────────────────────────────────────────────────────────

    const connectorTool: ConnectorTool = new ConnectorTool(host, page, canvas, nodes);

    /** The Connectors with a Node that is gone are taken out of the block. */
    function removeLostLinks(): void {
        const keys = page.link.lost.map((id) => `link:${id}`);
        write((now) => removeRecords(now, keys));
    }

    // ── The camera: where the map opens, where it was left, and kept to the editor ──────────

    /** Where the person left this map on this device, read as the View opens and written as they pan and zoom. */
    const viewMemory = new MapViewMemory(mapViewKey(memoryGraph, target));
    onDestroy(() => viewMemory.flush());

    $effect(() => {
        // Until the person takes hold of the map, it stands where it opens (`openView`) whenever its Nodes
        // are all sized: as it opens, and again as a picture arrives and its Node grows, which moves the
        // Nodes and never the zoom. From measured sizes only the page can give, so it cannot be derived.
        // A key or a press that lands before the map has been put there takes no hold of it
        // (`MapCanvas.takeHold`).
        if (canvas.held || canvas.width === 0 || canvas.height === 0 || canvas.shown.length === 0 || !canvas.shown.every((n) => canvas.sizes.has(n.line))) return;
        void canvas.boxes;
        untrack(() => {
            canvas.openView(viewMemory.kept);
            // A Node the map was opened at is brought into view once the map is laid out.
            if (nodes.selected !== null) canvas.reveal(nodes.selected);
        });
    });

    $effect(() => {
        // The view the person has, kept on the device for the next opening. Only once they have taken
        // hold of the map, which they can only after it has been put where it opens: the view it opened
        // with is not theirs to keep, and the camera it has before then is nobody's.
        void canvas.camera;
        if (canvas.held && canvas.width > 0 && canvas.height > 0) untrack(() => viewMemory.keep(canvas.viewNow()));
    });

    $effect(() => {
        // The editor measures itself in screen pixels, so it measures again when the map's zoom changes
        // under it: its caret and selection are then drawn where the words are.
        void canvas.camera.zoom;
        if (nodes.editing !== null) untrack(() => page.editorView()?.requestMeasure());
    });

    $effect(() => {
        // The View changed size under a Node being typed in: an on-screen keyboard opened over its
        // foot, or the window was resized. The Node is brought back into view where that hid some of
        // it. The size is the page's to give, so this cannot be derived.
        void canvas.width;
        void canvas.height;
        untrack(() => {
            if (nodes.editing !== null) canvas.revealTyped(nodes.editing);
        });
    });

    /**
     * Where a Command Bar shows (a phone, a tablet held upright), its buttons write at the editor's
     * caret. The map's one editor is put away while no Node is typed in, its caret still on the Node
     * last typed in: a button pressed then would write there, unseen. So the map holds the bar while
     * no Node is typed in, as a tab with tools of its own does, and has none to put on it: the bar
     * shows the editor's buttons only while there is a caret to act on.
     */
    $effect(() => {
        if (!editorContext.commandBarShowing || nodes.editing !== null) return;
        return offerCommandBarTools({ file: "mindmap", strip: noBarTools, pinned: noBarTools });
    });

    // ── Landing on a line: a search result, a task row, a block link ────────────────────────

    /**
     * The map was asked to show a line of its page (`reveal.ts`): it selects the Node the line is of,
     * opening any fold that hides it, and brings it into view. A request for the page's top selects nothing.
     */
    function landOn(request: RevealRequest | null): void {
        if (!request || request.target !== target || request.line === "top") return;
        const line = typeof request.line === "number" ? request.line + frontmatterLineOffset(page.text) : request.line.documentLine;
        const node = page.tree.byLine.get(line) ?? page.tree.nodes.find((each) => each.body.includes(line));
        if (!node) return;
        for (let above = node.parent; above; above = above.parent) if (folds.folded.has(above.line)) folds.toggle(above);
        nodes.picked = node.line;
        nodes.endEditing(false);
        connectorTool.picked = null;
        revealPicked();
    }
    /** The Node picked brought into view, where it is drawn. */
    function revealPicked(): void {
        if (nodes.picked !== null && canvas.boxes.has(nodes.picked)) canvas.reveal(nodes.picked);
    }
    /** The line asked for, held until the page's text is in and its Nodes are read. */
    let wanted = $state.raw<RevealRequest | null>(takeReveal(target));
    onDestroy(subscribeReveal((request) => request.target === target && (wanted = request)));
    $effect(() => {
        if (!wanted || page.tree.nodes.length === 0) return;
        const request = wanted;
        untrack(() => {
            wanted = null;
            landOn(request);
        });
    });

    // ── Files on a Node ─────────────────────────────────────────────────────────────────────

    const uploads = new MapUploads(page, canvas, nodes);
    onDestroy(() => uploads.clear());

    // ── Copy, cut, paste and Duplicate ──────────────────────────────────────────────────────

    const clipboard = new ClipboardActions(host, page, canvas, folds, nodes, pen, uploads);

    // ── Pointers, keys and menus ────────────────────────────────────────────────────────────

    const gestures: MapGestures = new MapGestures(host, page, canvas, nodes, pen, connectorTool);
    const menus = new MapMenus(host, page, canvas, folds, nodes, pen, connectorTool, clipboard, uploads);
    /** What the View draws of the pointers. */
    const pointerShown: PointerShown = $state({ panning: false, overLine: false });
    const pointer = new MapPointer(page, canvas, pen, gestures, menus, pointerShown);
    onDestroy(() => pointer.destroy());
    const keys = new MapKeys(host, page, canvas, folds, nodes, pen, connectorTool, clipboard, pointer);

    function openDocument(): void {
        openViewInPaneOf({ kind: "document", target }, panelId);
    }

    // ── The More menu: print, OPML, and the page as an ordinary page again ──────────────────

    /** What went wrong with a print or an export, said at the canvas's foot until it is dismissed. */
    let trouble = $state<string | null>(null);
    /** What the map says now. What it asked of a new Node is said only while that Node is typed in and still holds nothing. */
    const troubleNow = $derived(trouble === NEW_NODE_NEEDS_SOMETHING && !nodes.emptyNew() ? null : trouble);

    async function print(): Promise<void> {
        trouble = null;
        try {
            await printMap(page.text, target, canvas.sizes, () => (trouble = "The map's icons could not be loaded, so it is printed without them. Check your connection, then print again."));
        } catch (error) {
            console.error("[mind map] could not print the map", error);
            trouble = "The map could not be printed. Try again, or open the page as a document and print that.";
        }
    }

    async function exportOpml(): Promise<void> {
        trouble = null;
        try {
            await saveBlob(new Blob([toOpml(page.text, target)], { type: "text/x-opml" }), `${target}.opml`);
        } catch (error) {
            console.error("[mind map] could not save the OPML file", error);
            trouble = "The OPML file could not be saved. Try again in a moment.";
        }
    }

    /** The mark, the block and the ids are taken off the page, as one undo step. The outline stays, and so does this View. */
    function removeAsMindMap(): void {
        nodes.endEditing(false);
        connectorTool.picked = null;
        pen.setTool("select");
        write((now) => unmarkChanges(now));
    }

    // ── What is drawn round the selected Node ───────────────────────────────────────────────

    /** The selected Node, under a name of this file's own, which the template can tell from null. */
    const selectedNode = $derived(nodes.selectedNode);
    const selectedBox = $derived(nodes.selected !== null ? canvas.drawn.get(nodes.selected) : undefined);
    const editorBox = $derived(nodes.editing !== null ? canvas.boxes.get(nodes.editing) : undefined);
    /**
     * How wide the Node being typed in is drawn at rest. Its own drawing stays under the editor,
     * unseen, and is drawn again from the page as it is typed in, so it is the size the Node has when
     * the typing ends. The editor is never narrower: its pictures and players then take the widths
     * they have in the Node, and the Nodes round it stay where they are when typing starts.
     *
     * The width is the drawing's own, before rounding (`Size.exactW`). The whole-unit width is up to
     * half a unit more than the words take where a browser lays them out in fractions of a pixel, and
     * an editor held to it grew by that fraction after the resize observers had answered, at every
     * other letter: the browser raises an error for each such frame, and the window counts errors.
     */
    const restSize = $derived(nodes.editing !== null ? canvas.sizes.get(nodes.editing) : undefined);
    const restWidth = $derived(restSize?.exactW ?? restSize?.w);
    /** The colour of the Node being typed in: its editor is drawn in the same. */
    const editingFill = $derived(nodes.editing !== null ? page.fills.get(nodes.editing) : undefined);
    /** The icon of the Node being typed in: its editor is laid out as the Node is, with the icon over the caption. */
    const editingIcon = $derived(nodes.editing !== null ? iconOf(nodes.editing) : undefined);
    /** Whether the icons are open to choose from, for the selected Node: also while it is typed in. */
    const pickingIcon = $derived(selectedNode !== null && nodes.pickingIconOn === selectedNode.line);
    const centre = $derived(page.tree.roots[0]?.line ?? -1);
    /**
     * The [[Branch Line]]s, each to the Node at its child end. The line of a Node that is selected or
     * held is drawn as selected, and after the others, so it is not hidden where the lines of one
     * parent leave it together.
     */
    /** The `z` of the Node on `line`: zero unless a `stack` record brings it to the front or sends it to the back. */
    const depthOf = (line: number) => page.stack.get(line) ?? 0;
    /**
     * The Branch Lines in the layers they are drawn in (`stacking.ts`): each with the Node nearer the
     * front of the two it joins, and a selected Node's line last in its layer.
     */
    const branchLineLayers = $derived(
        byDepth(
            canvas.paths.map((path) => ({ ...path, selected: nodes.selected === path.key || pen.nodes.has(path.key) })).sort((a, b) => Number(a.selected) - Number(b.selected)),
            (path) => lineDepth(depthOf(path.from), depthOf(path.key)),
        ),
    );
    /** How the Node on `line` is drawn when it has no colour of its own (`nodeKind`). */
    const kindOf = (line: number) => {
        const node = page.tree.byLine.get(line);
        return node ? nodeKind(node, page.tree.roots[0]) : "leaf";
    };

    /** Where the Node bar stands in the View: over the selected Node, or under it when there is no room above. */
    let barWidth = $state(0);
    let barHeight = $state(0);
    const BAR_GAP = 10;
    const barAt = $derived.by(() => {
        if (!selectedBox || canvas.drag || pickingIcon) return null;
        const camera = canvas.camera;
        const [middle, top] = toView(camera, selectedBox.x + selectedBox.w / 2, selectedBox.y);
        const bottom = top + selectedBox.h * camera.zoom;
        const above = top - BAR_GAP - barHeight;
        return canvas.barPlace(middle, above >= 8 ? above : bottom + BAR_GAP + 26 * camera.zoom, barWidth, barHeight);
    });

    /**
     * Where the icons stand while one is chosen: under the selected Node, else over it, else beside
     * it, wherever they fit clear of the Node, so the Node shows the icon as it is chosen. On a phone,
     * at the canvas's foot.
     */
    let pickerWidth = $state(0);
    let pickerHeight = $state(0);
    const pickerAt = $derived.by(() => {
        if (!pickingIcon || !selectedBox) return null;
        const camera = canvas.camera;
        const [left, top] = toView(camera, selectedBox.x, selectedBox.y);
        const [right, bottom] = [left + selectedBox.w * camera.zoom, top + selectedBox.h * camera.zoom];
        const [middle, level] = [(left + right) / 2, (top + bottom) / 2 - pickerHeight / 2];
        const beside = (x: number) => canvas.barPlace(x + pickerWidth / 2, level, pickerWidth, pickerHeight);
        if (bottom + BAR_GAP + pickerHeight <= canvas.height - 8) return canvas.barPlace(middle, bottom + BAR_GAP, pickerWidth, pickerHeight);
        if (top - BAR_GAP - pickerHeight >= 8) return canvas.barPlace(middle, top - BAR_GAP - pickerHeight, pickerWidth, pickerHeight);
        if (right + BAR_GAP + pickerWidth <= canvas.width - 8) return beside(right + BAR_GAP);
        if (left - BAR_GAP - pickerWidth >= 8) return beside(left - BAR_GAP - pickerWidth);
        return canvas.barPlace(middle, bottom + BAR_GAP, pickerWidth, pickerHeight);
    });

    /** Where the selected Connector's bar stands: over its label's place on the line. */
    let linkBarWidth = $state(0);
    let linkBarHeight = $state(0);
    const linkBarAt = $derived.by(() => {
        const from = connectorTool.pickedLink && canvas.drawn.get(connectorTool.pickedLink.from);
        const to = connectorTool.pickedLink && canvas.drawn.get(connectorTool.pickedLink.to);
        if (!connectorTool.pickedLink || !from || !to) return null;
        // Out of the way while the line is bent, or one of its ends is moved.
        if (connectorTool.bending || connectorTool.ending) return null;
        const at = linkShape(connectorTool.pickedLink, canvas.drawn)!.label;
        const [x, y] = toView(canvas.camera, at.x, at.y);
        return canvas.barPlace(x, y - 18 - linkBarHeight, linkBarWidth, linkBarHeight);
    });
    /** The colour on the options panel's tab: the tool's, or with the lasso the first held line's. */
    const pickedInks = $derived(page.ink.inks.filter((each) => pen.picked.has(each.id)));
    const optionsColour = $derived(pen.tool === "lasso" ? (pickedInks[0]?.colour ?? pen.colour) : pen.colour);
    /** The thicknesses the panel offers: the tool's, or with the lasso those of the held lines' kind when they are of one kind. */
    const optionsWidths = $derived.by(() => {
        if (pen.drawTool) return { tool: pen.drawTool, width: pen.widthOf(pen.drawTool) };
        const kinds = new Set(pickedInks.map((each) => each.tool));
        if (pen.tool !== "lasso" || kinds.size !== 1) return null;
        const widths = new Set(pickedInks.map((each) => each.width));
        return { tool: pickedInks[0].tool, width: widths.size === 1 ? pickedInks[0].width : null };
    });

    /** Where the held Pen Lines' bar stands: over them, or under when there is no room above. */
    let inkBarWidth = $state(0);
    let inkBarHeight = $state(0);
    const inkBarAt = $derived.by(() => {
        const bounds = pen.pickedBounds;
        if (!bounds || pen.live) return null;
        const camera = canvas.camera;
        const [middle, top] = toView(camera, (bounds[0] + bounds[2]) / 2, bounds[1]);
        const bottom = top + (bounds[3] - bounds[1]) * camera.zoom;
        // Above the handle that turns the lines, which stands 24px over their box.
        const above = top - 44 - inkBarHeight;
        return canvas.barPlace(middle, above >= 8 ? above : bottom + 20, inkBarWidth, inkBarHeight);
    });

    const boxStyle = (box: Box) => `transform: translate(${box.x}px, ${box.y}px)`;
    const icon = (name: string, size = 16) => iconSvg(name, { size });
</script>

<!-- A copy, a cut or a paste is heard on the document: a browser sends it to the element with the
     keyboard, to the page's body or to the selection (`clipboardTarget`), and only the first is
     always inside the map. It is heard on its way down, before the element it was sent to hears it
     (`heardClipboard`). -->
<!-- The map's tools for the Command Bar: none (see the effect that offers them). -->
{#snippet noBarTools()}{/snippet}

<svelte:document
    onpastecapture={(event) => heardClipboard(event, clipboard.onPaste)}
    oncopycapture={(event) => heardClipboard(event, (each) => clipboard.onCopy(each))}
    oncutcapture={(event) => heardClipboard(event, (each) => clipboard.onCopy(each, true))}
/>
<!-- A page that is reloaded or closed runs no teardown: the view the person left is written as it goes.
     A release that never passed through the map (the element under the finger was taken out of the page) is heard here. -->
<svelte:window onpagehide={() => viewMemory.flush()} onpointerup={pointer.onReleaseElsewhere} onpointercancel={pointer.onReleaseElsewhere} />

<div class="mm-view" data-testid="mind-map-view" {@attach ownPinch} onkeydowncapture={() => canvas.takeHold()} onpointerdowncapture={() => canvas.takeHold()} onwheelcapture={() => canvas.takeHold()}>
    <MapToolbar compact={canvas.compact} zoom={canvas.camera.zoom} tool={pen.tool} locked={page.locked} undoable={page.undoable} redoable={page.redoable} onzoom={canvas.zoomBy} onfit={canvas.fit} onnew={() => nodes.newNode()} ontool={setTool} onundo={nodes.undo}>
        <MapMoreMenu marked={page.marked} parts={page.parts} onprint={() => void print()} onexport={() => void exportOpml()} onremove={removeAsMindMap} />
    </MapToolbar>
    <div
        class="mm-map"
        tabindex="0"
        role="tree"
        aria-label="Mind map of {target}"
        bind:this={mapElement}
        onkeydown={keys.onMapKey}
        onpointerdowncapture={pointer.onDownKept}
        onpointerdown={pointer.onDown}
        onpointermove={pointer.onMove}
        onpointerup={pointer.onUp}
        onpointercancel={pointer.onUp}
        onpointerleave={pointer.onLeave}
        onwheel={canvas.onWheel}
        ondblclick={gestures.onDoubleClick}
        onclickcapture={pointer.onClickCapture}
        ondragstart={pointer.onDragStart}
        oncontextmenu={menus.onContextMenu}
        ondragover={uploads.onDragOver}
        ondragleave={() => (uploads.dropOver = null)}
        ondrop={uploads.onDrop}
    >
        <div
            class={["mm-surface", pointer.panning && "mm-surface--panning", (canvas.drag || connectorTool.bending || connectorTool.ending) && "mm-surface--dragging", pen.tool !== "select" && "mm-surface--tool", pointer.overLine && "mm-surface--over-line", uploads.dropOver === "canvas" && "mm-surface--dropping"]}
            data-tool={pen.tool}
            style="background-position: {canvas.camera.left}px {canvas.camera.top}px; background-size: {canvas.gridStep}px {canvas.gridStep}px"
            bind:this={canvas.surface}
            bind:clientWidth={canvas.width}
            bind:clientHeight={canvas.height}
        >
            {#if page.sealed}
                <div class="mm-empty" data-testid="mind-map-sealed">
                    <p>{target} is a protected document, so EtherPK cannot draw it as a mind map. Open it as a document to read it.</p>
                    <button type="button" class="gk-button gk-button--primary" onclick={openDocument}>Open as document</button>
                </div>
            {:else if page.broken}
                <div class="mm-empty" data-testid="mind-map-broken">
                    <p>This map's block has lost its closing line, so the map cannot be drawn. Open the page as a document and end the block with ``` on a line of its own.</p>
                    <button type="button" class="gk-button gk-button--primary" onclick={openDocument}>Open as document</button>
                </div>
            {:else if canvas.shown.length === 0}
                <div class="mm-empty">
                    <p>This page has no blocks yet, so the map has nothing to draw.</p>
                    <button type="button" class="gk-button gk-button--primary" onclick={nodes.addFirst}>Add a node</button>
                </div>
            {/if}
            <div class="mm-world" style="transform: translate({canvas.camera.left}px, {canvas.camera.top}px) scale({canvas.camera.zoom})" style:--mm-zoom={canvas.camera.zoom}>
                <!-- A Branch Line is pressed to select the Node at its child end, by a wide unseen path over
                     it. Out of the accessibility tree: the Node is what is selected. -->
                <!-- The lines, the Nodes and the Pen Lines, each on the layer its place in the stack gives it
                     (`stacking.ts`): a Branch Line and a Connector go with the Node nearer the front. -->
                <div class="mm-stack">
                {#each branchLineLayers as layer (layer.z)}
                    <svg class="mm-branch-lines" aria-hidden="true" style:z-index={layerOf(layer.z, "line")} data-layer={layer.z}>
                        {#each layer.items as path (path.key)}
                            <g class={["mm-branch-line", path.selected && "mm-branch-line--selected"]} data-branch-line={path.key} data-branch-from={path.from} data-testid="mind-map-branch-line">
                                <path class="mm-branch-line-ink" d={path.d} />
                                <path class="mm-branch-line-press" d={path.d} />
                            </g>
                        {/each}
                    </svg>
                {/each}
                <ConnectorLayer links={connectorTool.drawnLinks} boxes={canvas.drawn} picked={connectorTool.picked} rubber={connectorTool.rubberDrawn} zoom={canvas.camera.zoom} depth={(link) => lineDepth(depthOf(link.from), depthOf(link.to))} />
                {#each canvas.shown as node (lineKeys.of(node.line))}
                    <NodeBox
                        {node}
                        lines={page.lines}
                        title={nodes.titleOf(node)}
                        box={canvas.drawn.get(node.line)!}
                        centre={node.line === centre}
                        main={kindOf(node.line) === "main"}
                        selected={nodes.selected === node.line}
                        from={connectorTool.ringed(node.line) || uploads.dropOver === node.line}
                        held={pen.nodes.has(node.line)}
                        editing={nodes.editing === node.line}
                        placed={page.placed.has(node.line)}
                        lifted={canvas.drag?.line === node.line}
                        folded={folds.folded.has(node.line)}
                        fill={page.fills.get(node.line)}
                        icon={iconOf(node.line)}
                        layer={page.stack.has(node.line) ? layerOf(page.stack.get(node.line)!, "node") : undefined}
                        concept={target}
                        {panelId}
                        resizable={nodes.selected === node.line && pen.tool === "select"}
                        measure={canvas.measure}
                        ontick={() => nodes.tickTask(node.line)}
                        onresize={(index, width) => nodes.resizePicture(node, index, width)}
                        onfold={() => folds.toggle(node)}
                    />
                {/each}
                <PenLayer inks={page.ink.inks} boxes={canvas.drawn} picked={pen.picked} fading={pen.fading} live={pen.liveMatrix} bind:path={livePath} />
                </div>
                <PenSelection bounds={pen.pickedBounds} loop={pen.loop} live={pen.liveMatrix} zoom={canvas.camera.zoom} handles={pen.nodes.size === 0} grab={pen.tool === "lasso"} />
                <ConnectorEnds dots={connectorTool.dots} handles={connectorTool.handles} zoom={canvas.camera.zoom} onpin={connectorTool.pinEnd} />
                {#if selectedNode && selectedBox && nodes.editing === null && !canvas.drag}
                    <!-- The handle of the selected Node, for a finger and a pen as much as a mouse: a Node
                         under it from the plus at its right. -->
                    <!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                    <button
                        type="button"
                        class="mm-plus"
                        style="transform: translate({selectedBox.x + selectedBox.w + (selectedNode.children.length > 0 ? 36 : 10)}px, {selectedBox.y + selectedBox.h / 2 - 11}px)"
                        aria-label="Add a node under this one"
                        data-tooltip="Add under" aria-description="Add under"
                        onclick={() => nodes.next(true)}>{@html icon("plus", 12)}</button
                    >
                    <!-- eslint-enable svelte/no-at-html-tags -->
                {/if}
                <div
                    class={["mm-editor", editorBox === undefined && "mm-editor--away", nodes.editing === centre && "mm-editor--centre", nodes.editing !== null && kindOf(nodes.editing) === "main" && "mm-editor--main", editingFill && !editingIcon && "mm-editor--filled", editingIcon && "mm-editor--icon", nodes.endsInMedia && "mm-editor--media-last", nodes.bodyWidth !== null && "mm-editor--media", nodes.hasBody && "mm-editor--body"]}
                    style={editorBox ? boxStyle(editorBox) : undefined}
                    style:--mm-rest-width={restWidth === undefined ? undefined : `${restWidth}px`}
                    style:--mm-body-width={nodes.bodyWidth === null ? undefined : `${nodes.bodyWidth}px`}
                    style:--gk-image-widest="{MAX_MEDIA_WIDTH}px"
                    style:--mm-fill={editingIcon ? undefined : editingFill}
                    style:--mm-ink={editingFill && !editingIcon ? inkFor(editingFill) : undefined}
                    style:--mm-paper={editingFill && !editingIcon ? paperFor(editingFill) : undefined}
                    data-testid="mind-map-node-editor"
                    onpointerdowncapture={nodes.keepOwnCaret}
                    onmousedown={(event) => {
                        // A press on the box's own room, not on anything in it: the keyboard stays in the words (`pressInRoom`).
                        if (event.target !== event.currentTarget || event.button !== 0) return;
                        event.preventDefault();
                        nodes.pressInRoom({ x: event.clientX, y: event.clientY });
                    }}
                    onkeydowncapture={(event) => {
                        nodes.keepOwnCaret();
                        keys.onEditorKey(event);
                    }}
                >
                    <!-- What the editor's size is heard by: a box the editor's own size, two levels down. A resize observer
                         answers in one frame only for boxes deeper than the last it told of, and a Node (in `.mm-stack`) is
                         deeper than the editor: a width written while typing redraws the Node, whose new width sets the
                         editor's least width, and the editor watched on its own box went unheard until the next frame, with an
                         error the window counts. Two levels down, it is deeper than any Node. -->
                    <span class="mm-editor-extent" aria-hidden="true"><span {@attach canvas.measureEditor}></span></span>
                    {#if editingIcon}
                        <!-- The icon stays over the caption while it is typed, where the Node drew it. -->
                        <NodeIconMark name={editingIcon.name} icon={editingIcon.icon} fill={editingFill} />
                    {/if}
                    {#if nodes.wordless && !editingIcon}
                        <!-- The empty row over a picture or a file is the Node's own words: said, so it does not read as a gap. -->
                        <span class="mm-editor-hint" aria-hidden="true" data-testid="mind-map-words-hint">Type to add text</span>
                    {/if}
                    <DocumentView
                        bind:this={page.editor}
                        view={{ kind: "document", target }}
                        {panelId}
                        {visibility}
                        embedded
                        shownRange={range}
                        oneBlock={() => nodes.next(false)}
                        oneBlockBreaks
                        guardWrittenIds
                        popoversOverPage
                        oncaret={page.read}
                        onopenintab={openDocument}
                    />
                </div>
            </div>
            {#if pen.tool !== "select" && pen.tool !== "connect"}
                <PenOptions {pen} colour={optionsColour} widths={optionsWidths} />
            {/if}
            {#if inkBarAt}
                <HeldBar x={inkBarAt.x} y={inkBarAt.y} nodes={pen.nodes.size > 0} lines={pen.picked.size > 0} bind:width={inkBarWidth} bind:height={inkBarHeight} onstack={(to) => pen.stackPicked(to)} onduplicate={() => pen.duplicatePicked()} ondelete={removeHeld} />
            {/if}
            {#if linkBarAt && connectorTool.pickedLink}
                <ConnectorBar x={linkBarAt.x} y={linkBarAt.y} link={connectorTool.pickedLink} bind:draft={connectorTool.labelDraft} bind:width={linkBarWidth} bind:height={linkBarHeight} onchange={connectorTool.changePicked} onarrow={connectorTool.action} onsave={connectorTool.saveLabel} onleave={() => mapElement?.focus()} ondelete={connectorTool.removePicked} />
            {/if}
            <MapNotices
                compact={canvas.compact}
                hint={pen.tool !== "connect" ? null : connectorTool.from === null ? "Press the node to connect from, or drag from it." : "Press the node to connect to."}
                trouble={troubleNow}
                deleted={nodes.deleted}
                lostInks={page.ink.lost.length}
                lostLinks={page.link.lost.length}
                damaged={page.damaged}
                ondismiss={() => (trouble = null)}
                onundo={() => nodes.undo()}
                onforget={() => (nodes.deleted = null)}
                onremoveinks={removeLostInks}
                onremovelinks={removeLostLinks}
                onopen={openDocument}
            />
            {#if pickingIcon && pickerAt && selectedNode}
                <IconPicker
                    x={pickerAt.x}
                    y={pickerAt.y}
                    compact={canvas.compact}
                    table={iconSet.table}
                    failed={iconSet.failed}
                    current={page.icons.get(selectedNode.line) ?? null}
                    bind:width={pickerWidth}
                    bind:height={pickerHeight}
                    onpick={nodes.iconSelected}
                    onclose={() => {
                        nodes.pickingIconOn = null;
                        nodes.backToNode();
                    }}
                />
            {/if}
            {#if barAt && selectedNode}
                <NodeBar
                    x={barAt.x}
                    y={barAt.y}
                    editing={nodes.editing === selectedNode.line}
                    parent={selectedNode.children.length > 0}
                    colour={page.fills.get(selectedNode.line) ?? null}
                    colouring={nodes.colouringOn === selectedNode.line}
                    compact={canvas.compact}
                    folded={folds.folded.has(selectedNode.line)}
                    placed={page.placed.has(selectedNode.line)}
                    bind:width={barWidth}
                    bind:height={barHeight}
                    onedit={() => nodes.selected !== null && void nodes.startEditing(nodes.selected)}
                    oncolouring={(open) => {
                        nodes.colouringOn = open ? selectedNode.line : null;
                        if (!open) nodes.backToNode();
                    }}
                    oncolour={nodes.colourSelected}
                    onicon={() => nodes.pickIcon(selectedNode.line)}
                    onmore={(anchor) => {
                        // A Node just made and still empty has nothing for a menu to act on yet.
                        if (nodes.emptyNew()) return nodes.askForSomething();
                        // The Node's own menu, raised at the button: every action of the Node, with those the bar has no room for.
                        const box = anchor.getBoundingClientRect();
                        const element = mapElement?.querySelector(`[data-node="${selectedNode.line}"]`);
                        if (element) menus.open(element, { x: 0, y: 0 }, box.left, box.top);
                    }}
                    onunder={() => nodes.next(true)}
                    onfold={() => folds.toggle(selectedNode)}
                    onconnect={() => (nodes.emptyNew() ? nodes.askForSomething() : connectorTool.connectFromSelected())}
                    onattach={() => nodes.selected !== null && uploads.attachWithDialog({ line: nodes.selected }, nodes.backToNode)}
                    onreset={nodes.resetPosition}
                    ondelete={nodes.remove}
                    ondone={() => nodes.endEditing()}
                />
            {/if}
        </div>
    </div>
</div>

<style>
    .mm-view {
        display: flex;
        flex-direction: column;
        height: 100%;
        background: var(--gk-surface-0);
        /* Two fingers zoom the map, never the app: the browser's pinch and its double-tap zoom are off
           over the whole View, bars included (`own-pinch.ts` refuses what this does not reach). One
           finger still scrolls a bar or a list. */
        touch-action: pan-x pan-y;
        /* A Node's box, which the editor over it shares, so the words stand still when typing starts. */
        --mm-pad-y: 0.375rem;
        --mm-pad-x: 0.875rem;
        --mm-radius: 0.625rem;
        --mm-max: 20rem;
        /* The words under a Node's icon wrap sooner: a caption under a small picture. */
        --mm-caption-max: 12rem;
        /* A Node with a picture or a player can be wider than one of words alone. */
        --mm-media-max: 40rem;
    }
    .mm-map {
        position: relative;
        flex: 1;
        min-height: 0;
        outline: none;
    }
    .mm-surface {
        position: absolute;
        inset: 0;
        /* The canvas's own colour, for what paints a gap round a Node (`NodeBox.svelte`): a coloured Node
           sets the theme's surface tokens to its own colour for what is inside it. */
        --mm-canvas: var(--gk-surface-0);
        /* Clipped, never scrolled: the editor inside asks to be scrolled into view, and a canvas that
           scrolled would stand apart from its own camera. */
        overflow: clip;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        /* The arrow, as on a Node: a drag of the canvas shows the closed hand while it lasts. */
        cursor: default;
        background-image: radial-gradient(var(--gk-border-strong) 1px, transparent 1px);
    }
    .mm-surface--panning,
    .mm-surface--dragging {
        cursor: grabbing;
    }
    /* A tool in hand draws where it is pressed: a cross marks the spot, over Nodes too (`NodeBox.svelte`). */
    .mm-surface--tool:not(.mm-surface--panning) {
        cursor: crosshair;
    }
    /* No `will-change`: a layer held ready for a transform keeps the bitmap of the zoom it was drawn
       at, and the map would be blurred at every other zoom until something redrew it. */
    .mm-world {
        position: absolute;
        left: 0;
        top: 0;
        transform-origin: 0 0;
    }
    .mm-branch-lines {
        position: absolute;
        left: 0;
        top: 0;
        width: 1px;
        height: 1px;
        overflow: visible;
        pointer-events: none;
    }
    .mm-branch-line-ink {
        fill: none;
        stroke: var(--gk-text-subtle);
        stroke-width: 1.5;
        stroke-linecap: round;
    }
    /* The Branch Line of a selected Node, in the ink of the Node's ring. */
    .mm-branch-line--selected .mm-branch-line-ink {
        stroke: var(--gk-text-strong);
        stroke-width: 2;
    }
    /* What a press on a Branch Line lands on: wider than the line, and unseen. It keeps the canvas's
       own cursor, the arrow, as a Node and a Connector do. Its width is on screen, so the line is as
       easy to press at any zoom (`--mm-zoom` is the map's zoom, set on `.mm-world`). */
    .mm-branch-line-press {
        fill: none;
        stroke: transparent;
        stroke-width: calc(18px / var(--mm-zoom, 1));
        pointer-events: stroke;
    }
    @media (pointer: coarse) {
        .mm-branch-line-press {
            stroke-width: calc(28px / var(--mm-zoom, 1));
        }
    }
    /* Pointed at with the pointer in hand, a Branch Line darkens: a press would select its Node. */
    @media (hover: hover) {
        .mm-surface[data-tool="select"]:not(.mm-surface--panning, .mm-surface--dragging) .mm-branch-line:not(.mm-branch-line--selected):hover .mm-branch-line-ink {
            stroke: var(--gk-text-default);
        }
    }
    /* Files dragged over empty canvas: dropped, they make a Node there. */
    .mm-surface--dropping {
        outline: 2px dashed var(--gk-text-muted);
        outline-offset: -6px;
    }
    /* The lines, the Nodes and the Pen Lines stack among themselves, and never over the editor, the handles or the bars. */
    .mm-stack {
        position: absolute;
        left: 0;
        top: 0;
        isolation: isolate;
    }
    /* Over a Pen Line the pointer would pick, the arrow, where empty canvas shows the hand that pans it. */
    .mm-surface--over-line:not(.mm-surface--panning) {
        cursor: default;
    }

    /* The selected Node's handle: a new Node under it. */
    .mm-plus {
        position: absolute;
        left: 0;
        top: 0;
        display: grid;
        place-items: center;
        width: 1.375rem;
        height: 1.375rem;
        padding: 0;
        border: 1px solid var(--gk-border-strong);
        border-radius: 999px;
        background: var(--gk-surface-0);
        color: var(--gk-text-muted);
        cursor: pointer;
    }
    .mm-plus:hover {
        border-color: var(--gk-text-strong);
        color: var(--gk-text-strong);
    }
    /* The press area reaches past the drawn ring, for a finger, and stops short of the Node's own box. */
    .mm-plus::after {
        content: "";
        position: absolute;
        inset: -0.625rem;
    }

    /* ── The editor, over the Node being typed in: its box is the Node's own (`NodeBox.svelte`) ── */
    .mm-editor--filled :global(a) {
        color: inherit;
        text-decoration: underline;
    }
    .mm-editor--filled :global(.cm-content) {
        color: var(--mm-ink);
        caret-color: var(--mm-ink);
    }
    .mm-editor {
        z-index: 3;
        /* Never narrower than the Node is at rest (`restWidth`): a Node that holds a picture, a player
           or a long line under its words is wider than a Node of words, and the editor is as wide.
           Less a fiftieth of a unit, which is more than the smallest step a browser lays out in: an
           editor whose words are exactly as wide as the Node's is then never widened by the width
           read from the Node, which would be a resize after the resize observers had answered. */
        min-width: max(4.5rem, calc(var(--mm-rest-width, 0px) - 0.02px));
        cursor: text;
        user-select: text;
        -webkit-user-select: text;
        /* On the box's edge, as the selected Node's ring is (`NodeBox.svelte`). */
        outline: 2px solid var(--gk-accent);
        outline-offset: 0;
    }
    .mm-editor :global(.cm-content) {
        padding: 0;
    }
    /* The editor's own box, inside it (its padding box, which changes as its outer box does), for its size to be heard. */
    .mm-editor-extent {
        position: absolute;
        inset: 0;
        pointer-events: none;
    }
    .mm-editor-extent > span {
        display: block;
        width: 100%;
        height: 100%;
    }
    /* The editor of a Node with an icon: as narrow as that Node can be, its caption centred and wrapped where the Node wraps it. */
    .mm-editor.mm-editor--icon {
        min-width: max(4.5rem, calc(var(--mm-rest-width, 0px) - 0.02px));
        max-width: calc(var(--mm-caption-max) + 1rem + 2px);
    }
    .mm-editor--icon :global(.cm-line) {
        text-align: center;
    }
    /* The Node's own ring says where the keyboard is: the editor's dotted one inside it says it twice. */
    .mm-editor :global(.cm-editor.cm-focused) {
        outline: none;
    }
    /* The caret of a Node with no words stands on the left edge of the editor's two scrollers, which
       clip what is outside them, so they cut it off. Each is given 2px of room on that side, taken
       back by its margin, so the words stay where they were. They stay scrollers: the editor reads
       where a press landed from them, and misplaced the caret when they were not. */
    .mm-editor :global(.cm-scroller),
    .mm-editor :global(.document-view__editor) {
        margin-left: -2px;
        padding-left: 2px;
    }
    .mm-editor :global(.cm-line) {
        padding-left: 0;
    }
    /* The Node's words keep to the width of a Node of words, whatever the body under them takes, as
       they do at rest (`.mm-words` in `NodeBox.svelte`): the editor's first line, less the 2px its
       caret has at the line's end. The width is the words' own, so the line's box is its content's. */
    .mm-editor :global(.cm-line:not(.cm-line ~ .cm-line)) {
        box-sizing: content-box;
        max-width: calc(var(--mm-max) - 2 * var(--mm-pad-x) - 4px);
    }
    /* An icon Node's words are a caption, wrapped at the caption's width as at rest (`.mm-node--icon .mm-words` in
       `NodeBox.svelte`). At rest its icon, words and body stand apart by the Node's flex gap; the editor holds the words
       and the body in one box, so the gap between them is the words' row's own. */
    .mm-editor--icon :global(.cm-line:not(.cm-line ~ .cm-line)) {
        max-width: calc(var(--mm-caption-max) - 4px);
    }
    .mm-editor--icon.mm-editor--body :global(.cm-line:not(.cm-line ~ .cm-line)) {
        padding-bottom: 0.125rem;
    }
    /* The lines under them wrap in the body's own width where it holds a picture or a player (`body-width.ts`). */
    .mm-editor--media :global(.cm-line ~ .cm-line) {
        box-sizing: content-box;
        max-width: calc(var(--mm-body-width) - 2px);
    }
    /* While a picture's handle is dragged its line is as wide as the picture is made, so the editor
       makes room for it as the Node does at rest (`startResize` in `NodeBody.svelte`). The widest it
       goes is the map's own (`--gk-image-widest`, on the editor), not this column, which is only as
       wide as the picture was. */
    .mm-editor--media :global(.cm-line:has(.cm-md-resizing)) {
        max-width: none;
    }
    /* And the editor's box is as wide as a Node that holds a picture may be, so all of the picture
       is in it as it grows. At other times the box is the Node's width at rest, or a Node of words'. */
    .mm-editor:has(:global(.cm-md-resizing)) {
        max-width: var(--mm-media-max);
    }
    /* A picture whose line gives no width is held to the height it has in the Node at rest
       (`THUMBNAIL_MAX_HEIGHT` in `AssetImage.svelte`), and keeps its shape. One with a width is as
       tall as the width makes it, in the Node and here. */
    .mm-editor :global(.cm-md-image img:not([style*="max-width"])) {
        width: auto;
        max-height: 192px;
    }
    /* A small picture's handle is on its corner here, as the Node's grip is at rest (`.mm-grip`). A document
       puts it outside the corner (`cm-md-image--small`), where this editor, no larger than what it holds,
       would cut it off: a press there landed on the picture's line and showed its markdown. */
    .mm-editor :global(.cm-md-image--small .cm-md-resize-handle) {
        right: calc(var(--gk-image-gap-right, 0px) + 2px);
        bottom: calc(var(--gk-image-gap-bottom, 0px) + 2px);
    }
    .mm-editor--main :global(.cm-content),
    .mm-editor--centre :global(.cm-content) {
        font-weight: 600;
    }
    /* The lines under the Node's words are a body's, at the body's weight (`.mm-body` in `NodeBody.svelte`). */
    .mm-editor--main :global(.cm-line ~ .cm-line),
    .mm-editor--centre :global(.cm-line ~ .cm-line) {
        font-weight: 400;
    }
    /* On the Node's empty first row, where its words are typed: gone with the first letter. */
    .mm-editor-hint {
        position: absolute;
        /* Over the editor, which has a fill of its own. */
        z-index: 1;
        left: var(--mm-pad-x);
        top: var(--mm-pad-y);
        color: var(--gk-text-subtle);
        font-weight: 400;
        pointer-events: none;
        user-select: none;
        white-space: nowrap;
    }
    .mm-editor--centre .mm-editor-hint {
        left: calc(var(--mm-pad-x) + 0.25rem);
        top: calc(var(--mm-pad-y) + 0.25rem);
    }
    /* Not drawn while no Node is edited, but kept laid out, so it holds the page and can take the keyboard at once. */
    .mm-editor--away {
        visibility: hidden;
        pointer-events: none;
        transform: translate(-200vw, 0);
        width: 20rem;
        height: 4rem;
        overflow: hidden;
    }

    .mm-empty {
        position: absolute;
        inset: 2rem;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.75rem;
        color: var(--gk-text-muted);
        cursor: default;
        /* Its words and its button take a press. The canvas round them is the canvas's: a double press or a right-click there makes the first Node. */
        pointer-events: none;
    }
    .mm-empty > :global(*) {
        pointer-events: auto;
    }
</style>
