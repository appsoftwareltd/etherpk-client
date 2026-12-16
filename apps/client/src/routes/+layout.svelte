<script lang="ts">
    import "@fontsource-variable/inter/opsz.css";
    import "@fontsource-variable/inter/opsz-italic.css";
    import "../app.css";
    import { carryThemeToSiblingApp } from "@appsoftwareltd/etherpk-shared/theme";
    import { onMount } from "svelte";
    import { beforeNavigate } from "$app/navigation";
    import { continueIfSignedInElsewhere } from "@appsoftwareltd/etherpk-shared";
    import { updated } from "$app/state";
    import { goto } from "$app/navigation";
    import { watchAppInstall } from "#lib/storage/app-install.js";
    import CloseDialog from "#lib/native/CloseDialog.svelte";
    import { nativePlatform } from "#lib/native/bridge.js";
    import { startedInstalledApp } from "#lib/native/first-launch.js";
    import { leadsToAbsentPage } from "#lib/native/installed-pages.js";
    import { DASHBOARD_PATH } from "#lib/navigation/dashboard-address.js";
    import InstallAppDialog from "#lib/install/InstallAppDialog.svelte";
    import TooltipHost from "#lib/surface/ui/TooltipHost.svelte";
    import { welcomeInstalledApp } from "#lib/install/install-notices.js";
    import { launchTarget } from "#lib/install/launch-target.js";
    import { type FileLaunch, filesOfLaunch } from "#lib/plain/launched-file.js";
    import { launchedFiles } from "#lib/plain/launched-file.svelte.js";
    import { watchOverlayHistory } from "#lib/navigation/overlay-history.svelte.js";
    import { showNotice } from "#lib/activity/notices.js";
    import { markUpdateReload, takeUpdateReload, UPDATE_RELOAD_NOTICE, updateReloadText } from "#lib/update/update-reload.js";
    import { RUNNING_BUILD } from "#lib/update/running-build.js";

    let { children, data } = $props();

    // Back closes the Search, dialog, full window or drawer on top, on every page (ADR 0023, 2026-11-27).
    watchOverlayHistory();

    // A link to another of the deployment's apps carries the theme chosen here (theme.ts).
    function carryTheme(event: Event) {
        carryThemeToSiblingApp(event, [data.serverPortalUrl, data.corporateHomeUrl]);
    }

    /** Chromium's launch queue, where the manifest's `launch_handler` delivers a launch. */
    type LaunchQueue = { setConsumer(consumer: (params: { targetURL?: string } & FileLaunch) => void): void };
    // The address this page was opened at, read before any client-side navigation: the launch
    // that opened the page also arrives in the queue, and must not be carried out twice.
    const openedHref = typeof location === "undefined" ? "" : location.href;

    /**
     * A navigation that changes only a history entry's state: a shallow write of the app's own, or
     * Back or Forward between two entries of one address (a Dismissable Overlay's entry going, two
     * Visits to one page). Loading the page again there would throw away the open graph to close a
     * dialog.
     */
    function changesStateOnly({ from, to, shallow, type }: Parameters<Parameters<typeof beforeNavigate>[0]>[0]): boolean {
        if (shallow && type === "goto") return true;
        return type === "popstate" && from?.url.href === to?.url.href;
    }

    // A deployed update must not leave this tab running stale client code: once the
    // version poll (vite.config `version.pollInterval`) sees a new build, the next
    // client-side navigation becomes a full-page load, picking up the new hashed assets.
    // Mixed-version tabs caused days of unreproducible bug reports (2026-07-28/29).
    // The load closes the open graph and opens it again, so the page that leaves records why, and
    // the page that loads says so in a notice (update-reload.ts).
    beforeNavigate((navigation) => {
        if (changesStateOnly(navigation)) return;
        const { willUnload, to, cancel } = navigation;

        // A Native App holds no public pages, and nothing answers for one.
        if (willUnload || !to?.url) return;
        if (leadsToAbsentPage(to.url)) {
            cancel();
            if (location.pathname !== DASHBOARD_PATH) void goto(DASHBOARD_PATH);
        } else if (updated.current) {
            markUpdateReload(() => sessionStorage, RUNNING_BUILD);
            location.href = to.url.href;
        }
    });

    onMount(() => {
        // An update loaded this page: say so, with the version the tab now runs.
        const left = takeUpdateReload(() => sessionStorage);
        if (left) showNotice({ id: UPDATE_RELOAD_NOTICE, tone: "info", text: updateReloadText(left, RUNNING_BUILD) });
        // A sign-in made at the account site since the last silent check missed: ask there, and
        // go through the silent check on a yes, so the visit comes back signed in.
        if (data.signedInElsewhereCheck) void continueIfSignedInElsewhere(data.signedInElsewhereCheck);
        // The service worker (src/service-worker/index.ts, ADR 0142) keeps the app's files so the
        // app starts with no network, and makes it installable. SvelteKit builds it as a module.
        // Registering a new script at the same scope replaces the old `/sw.js`.
        // A desktop Native App's is for the Theme preview alone, and the Android app has none
        // (src/service-worker/installed.ts).
        if ("serviceWorker" in navigator && nativePlatform() !== "android") {
            navigator.serviceWorker.register("/service-worker.js", { type: "module" }).catch((err) => {
                console.warn("[sw] Registration failed:", err);
            });
        }
        // Catch the browser's one-shot install offer now (or adopt the one `app.html` held), so
        // every Install entry can show it later: an installed app is what earns persistent
        // storage on a phone (the workspace layout asks for it).
        // A file shared to Quick notes is kept on the device and uploaded after, and the person
        // may have left before it went (ADR 0186). Whatever is still waiting is sent as the app
        // starts, on any page, once the page has settled. Loaded on demand: most starts have none.
        const sendWaitingUploads = () =>
            void import("#lib/storage/synced/queued-uploads-device.js").then((uploads) => uploads.sendQueuedUploadsAtStart()).catch(() => {});
        if ("requestIdleCallback" in window) requestIdleCallback(sendWaitingUploads, { timeout: 10_000 });
        else setTimeout(sendWaitingUploads, 3_000);
        void startedInstalledApp();
        const stopWatching = watchAppInstall();
        welcomeInstalledApp();
        // The manifest's `launch_handler` focuses the open window for a new launch instead of
        // opening another. A plain launch leaves the person where they were; a shortcut or a
        // share is carried out in this window.
        const queue = (window as Window & { launchQueue?: LaunchQueue }).launchQueue;
        queue?.setConsumer((params) => {
            // A launch from a file in the device's file manager carries the file (the manifest's
            // `file_handlers`): kept for `/open-file`, the launch's address, to show.
            const files = filesOfLaunch(params);
            if (files.length > 0) launchedFiles.set(files.map((handle) => ({ handle, folder: null })));
            const target = launchTarget(params.targetURL, location.origin, openedHref);
            if (target) void goto(target);
        });
        return stopWatching;
    });
</script>

<svelte:document onpointerdowncapture={carryTheme} onclickcapture={carryTheme} />

{@render children()}

<InstallAppDialog />
<CloseDialog />

<!-- The one tooltip, for every control that carries `data-tooltip` (surface/tooltip.ts). -->
<TooltipHost />
