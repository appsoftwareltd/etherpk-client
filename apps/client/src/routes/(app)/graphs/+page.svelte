<script lang="ts">
    /**
     * The Dashboard's former address, `/graphs`: sent on to `/dashboard` with its query and its
     * fragment, so a saved link to a tab, and a link an earlier Sync Server or Headless Client
     * wrote, still arrives. The browser does it, not the server: the service worker and a Native
     * App answer this address with a page they hold, and no server sees a fragment. Kept until
     * the releases that wrote the former address are out of use (MAINTENANCE.md).
     */
    import { onMount } from 'svelte'

    import { goto } from '$app/navigation'

    import OpeningNotice from '#lib/components/OpeningNotice.svelte'
    import { movedDashboardAddress } from '#lib/navigation/dashboard-address.js'

    onMount(() => void goto(movedDashboardAddress(location), { replace: true }))
</script>

<OpeningNotice testid="former-dashboard-address" />
