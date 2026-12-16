<script lang="ts">
    import ClientAccountNavigationMenu from "#lib/components/ClientAccountNavigationMenu.svelte";
    import GraphNavigationMenu from "#lib/components/GraphNavigationMenu.svelte";
    import ThemeToggle from "@appsoftwareltd/etherpk-shared/theme-toggle";
    import { PUBLIC_DOCS_URL, GRAPHS_MENU_LABEL, buildApplicationNavigation, type AccountPlacement } from "@appsoftwareltd/etherpk-shared";
    import ApplicationHeader from "@appsoftwareltd/etherpk-shared/application-header";
    import { linkOpening } from "#lib/native/links.js";
    import MarketingFooter from "@appsoftwareltd/etherpk-shared/marketing-footer";
    import { RUNNING_BUILD } from "#lib/update/running-build.js";
    import { MANAGED_SERVICE_OPERATOR, MANAGED_SERVICE_OPERATOR_NOTICE } from "@appsoftwareltd/etherpk-shared/legal";

    let { children, data } = $props();

    const navItems = $derived(buildApplicationNavigation({
        managed: data.managedService,
        signedIn: data.managedSessionAvailable,
        syncServerUrl: data.serverPortalUrl,
        pricingUrl: data.corporatePricingUrl,
        graphsUrl: "/dashboard",
        graphsMenu: true,
    }));
</script>

<div class="isolate flex min-h-screen flex-col">
    {#snippet headerActions()}
        <div class="hidden items-center lg:flex">
            <ThemeToggle themePreference={data.themePreference} resolvedTheme={data.resolvedTheme} />
        </div>
    {/snippet}

    <!-- Client authentication is visible on the home page as well as inside the app. -->
    {#snippet account(placement: AccountPlacement)}
        <ClientAccountNavigationMenu
            {placement}
            managedSessionAvailable={data.managedSessionAvailable}
            managedAccountUrl={data.corporateAccountUrl}
            managedBillingUrl={data.corporateBillingUrl}
            managedDeleteAccountUrl={data.corporateDeleteAccountUrl}
        />
    {/snippet}

    {#snippet mobileUtilities()}
        <div class="flex justify-center">
            <ThemeToggle themePreference={data.themePreference} resolvedTheme={data.resolvedTheme} />
        </div>
    {/snippet}


{#snippet graphsMenu()}
    <GraphNavigationMenu />
{/snippet}

    <ApplicationHeader
        items={navItems}
        actions={headerActions}
        {account}
        itemMenu={{ label: GRAPHS_MENU_LABEL, panel: graphsMenu }}
        {mobileUtilities}
        brandHref={data.deploymentHomeUrl}
        linkOpening={linkOpening("same-tab")}
        buildStamp={RUNNING_BUILD}
        testId="marketing-header"
    />

    <main class="flex-1">
        {@render children()}
    </main>

    <!-- EtherPK's pages on a managed Client, the operator's on a self-hosted one, or none. The Client
         is the same landing page as Corporate's, so it offers Pricing and Contact where EtherPK
         runs it. -->
    <MarketingFooter
        buildStamp={RUNNING_BUILD}
        copyrightHolder={data.managedService ? MANAGED_SERVICE_OPERATOR.name : "EtherPK"}
        operatorNotice={data.managedService ? MANAGED_SERVICE_OPERATOR_NOTICE : null}
        links={{
            accountUrl: data.managedSessionAvailable ? data.corporateAccountUrl : null,
            // The managed Sync Server has no pages for a person, so the footer links none.
            syncServerUrl: data.managedService ? null : data.serverPortalUrl,
            graphsUrl: "/dashboard",
            pricingUrl: data.corporatePricingUrl,
            docsUrl: PUBLIC_DOCS_URL,
            contactUrl: data.legalLinks.contactUrl,
            termsUrl: data.legalLinks.termsUrl,
            privacyUrl: data.legalLinks.privacyUrl,
        }}
    />
</div>
