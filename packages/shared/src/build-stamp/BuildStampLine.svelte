<script lang="ts">
    /**
     * The Build Stamp as one quiet line, `Version 1.18.0 (99c6936)`, at the foot of an app's account
     * menu, its phone drawer and its footer: what a person reads out when they report a fault. Its
     * text can be selected and copied, and hovering it gives the whole commit and the build time.
     * It is no menu item, so a menu's arrow keys pass over it.
     */
    import { buildStampDetail, buildStampLabel, type BuildInfo } from "./build-stamp";

    let { info, class: className = "", testId = "build-stamp" }: { info: BuildInfo; class?: string; testId?: string } = $props();
</script>

<p
    data-testid={testId}
    title={buildStampDetail(info)}
    class={["select-text text-sm text-neutral-500 tabular-nums dark:text-neutral-400", className]}
>
    {buildStampLabel(info)}
</p>
