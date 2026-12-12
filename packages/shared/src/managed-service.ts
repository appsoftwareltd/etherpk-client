import { z } from 'zod'

export const MANAGED_SYNC_AUDIENCE = 'urn:etherpk:managed-sync'
export const MANAGED_SYNC_SCOPE = 'sync'
export const ENTITLEMENT_AUDIENCE = 'urn:etherpk:sync-entitlements'
export const ENTITLEMENT_SERVICE = 'managed-sync'
export const ENTITLEMENT_READ_SCOPE = 'entitlements:read'
export const MANAGED_USAGE_SCOPE = 'managed-usage:read'
export const ENTITLEMENT_SUBJECT_CLAIM = 'https://etherpk.com/claims/entitlement-subject'

/** The longest version retention period a statement or a server setting may ask for: ten years. */
export const MAX_VERSION_RETENTION_DAYS = 3650

/** The `billing-account:<id>` prefix every entitlement subject carries. */
export const ENTITLEMENT_SUBJECT_PREFIX = 'billing-account:'

/**
 * Version-agnostic, like `isUuid` on the Server: any UUID version matches, so an id minted as a
 * uuidv7 is recognised as readily as a v4. One pattern, here, next to the claim it belongs to.
 */
export const ENTITLEMENT_SUBJECT_PATTERN =
    /^billing-account:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Is this a well-formed `billing-account:<uuid>` subject? */
export function isEntitlementSubject(value: unknown): value is string {
    return typeof value === 'string' && ENTITLEMENT_SUBJECT_PATTERN.test(value)
}

const httpsUrl = z.url().refine((value) => {
    const url = new URL(value)
    // RFC 6761 reserves localhost and every name beneath it for loopback use, matching the
    // server-side config parsers.
    return url.protocol === 'https:'
        || url.hostname === 'localhost'
        || url.hostname.endsWith('.localhost')
        || url.hostname === '127.0.0.1'
        || url.hostname === '[::1]'
}, 'URL must use HTTPS except on localhost')

const authCapabilitySchema = z.discriminatedUnion('mode', [
    z.strictObject({
        mode: z.literal('standalone'),
        portalUrl: httpsUrl,
        pat: z.boolean(),
    }),
    z.strictObject({
        mode: z.literal('oidc'),
        portalUrl: httpsUrl,
        issuer: httpsUrl,
        pat: z.boolean(),
    }),
])

export const syncServerCapabilitiesSchema = z.strictObject({
    syncApiVersion: z.literal(1),
    auth: authCapabilitySchema,
})

export type SyncServerCapabilities = z.infer<typeof syncServerCapabilitiesSchema>

export const entitlementLimitsSchema = z.strictObject({
    ownedGraphs: z.int().nonnegative(),
    ownedStorageBytes: z.int().nonnegative(),
    playersPerGraph: z.int().nonnegative(),
    assetBytes: z.int().nonnegative(),
    assetChunks: z.int().nonnegative(),
    /**
     * How many days a synced graph keeps its Document Versions, Deleted Documents and Deleted
     * Assets (ADR 0184); 0 keeps none. Optional so that a statement issued without it stays
     * readable: the Sync Server applies its own default when it is absent. An issuer sends it
     * only to a Sync Server whose schema knows it, because the schema is strict.
     */
    versionRetentionDays: z.int().min(0).max(MAX_VERSION_RETENTION_DAYS).optional(),
})

export type EntitlementLimits = z.infer<typeof entitlementLimitsSchema>

/**
 * Set, and only ever `true`, while the Billing Account's subscription has a payment outstanding
 * (Stripe `past_due` or `unpaid`). It explains a `grace` or `read_only` status as a failed
 * payment rather than an ended plan, so the Client can say "fix your payment" instead of "your
 * subscription has ended". Issuers omit it otherwise, which keeps every other statement readable
 * by a Sync Server whose strict schema predates the field.
 */
const paymentOverdueSchema = z.literal(true).optional()

/**
 * When the Billing Account's trial ends, set only while the trial runs, so the Client and the Sync
 * portal can say "Trial, ends 7 Oct" as the Billing page does. Omitted otherwise, as
 * `paymentOverdue` is.
 */
const trialEndsAtSchema = z.iso.datetime({ offset: true }).optional()

export const serviceEntitlementSchema = z.strictObject({
    eventId: z.uuid(),
    issuer: httpsUrl,
    audience: z.literal(ENTITLEMENT_AUDIENCE),
    subject: z.string().regex(ENTITLEMENT_SUBJECT_PATTERN),
    service: z.literal(ENTITLEMENT_SERVICE),
    revision: z.int().positive(),
    status: z.enum(['active', 'grace', 'read_only', 'suspended', 'identity_disabled']),
    plan: z.string().min(1).max(64),
    limits: entitlementLimitsSchema,
    paymentOverdue: paymentOverdueSchema,
    trialEndsAt: trialEndsAtSchema,
    effectiveAt: z.iso.datetime({ offset: true }),
    expiresAt: z.iso.datetime({ offset: true }),
}).refine(
    ({ effectiveAt, expiresAt }) => Date.parse(expiresAt) > Date.parse(effectiveAt),
    { message: 'expiresAt must be later than effectiveAt', path: ['expiresAt'] },
)

export type ServiceEntitlement = z.infer<typeof serviceEntitlementSchema>

/** Content-free aggregate usage which the Sync data plane may expose to Corporate. */
export const managedUsageSchema = z.strictObject({
    subject: z.string().regex(ENTITLEMENT_SUBJECT_PATTERN),
    service: z.literal(ENTITLEMENT_SERVICE),
    measuredAt: z.iso.datetime({ offset: true }),
    ownedGraphs: z.int().nonnegative(),
    ownedStorageBytes: z.int().nonnegative(),
})

export type ManagedUsage = z.infer<typeof managedUsageSchema>

const syncAuthenticationSchema = z.discriminatedUnion('mode', [
    z.strictObject({
        mode: z.literal('standalone'),
        method: z.enum(['session', 'pat']),
    }),
    z.strictObject({
        mode: z.literal('managed'),
        method: z.enum(['oidc', 'pat']),
    }),
])

/**
 * The authenticated, provider-neutral account view exposed by a Sync Server.
 * Provider subjects and entitlement subjects stay server-side because callers only
 * need the stable service-local Principal, display profile, limits, and usage.
 */
export const syncAccountSummarySchema = z.strictObject({
    principal: z.strictObject({
        id: z.uuid(),
        email: z.email().nullable(),
        name: z.string().min(1).nullable(),
        image: httpsUrl.nullable(),
        /** The server has verified this address. Optional: an older Server does not send it. */
        emailVerified: z.boolean().optional(),
    }),
    authentication: syncAuthenticationSchema,
    /**
     * Whether an invite here finds only an account whose address the server has verified: always
     * on Managed Sync, and on a self-hosted server that sends email. Optional: an older Server
     * does not send it.
     */
    invitesNeedVerifiedEmail: z.boolean().optional(),
    /**
     * Where the EtherPK Client for this deployment lives (`CLIENT_PUBLIC_URL`), so a device that
     * knows only the Sync Server - the Headless Client asking to be approved - can name the app
     * the user must open. Optional: an older Server does not send it.
     */
    clientUrl: httpsUrl.optional(),
    /**
     * Recovery Code storage for this account (ADR 0237): whether the server offers it, whether it
     * holds a code for the account, and when that code was last read. Optional: an older Server
     * does not send it, and a Client then offers no storage.
     */
    recoveryCodeStorage: z
        .strictObject({
            available: z.boolean(),
            stored: z.boolean(),
            lastReadAt: z.iso.datetime().nullable(),
        })
        .optional(),
    entitlement: z.strictObject({
        plan: z.string().min(1).max(64),
        status: serviceEntitlementSchema.shape.status,
        limits: entitlementLimitsSchema,
        paymentOverdue: paymentOverdueSchema,
        trialEndsAt: trialEndsAtSchema,
        usage: z.strictObject({
            ownedGraphs: z.int().nonnegative(),
            ownedStorageBytes: z.int().nonnegative(),
        }),
    }),
})

export type SyncAccountSummary = z.infer<typeof syncAccountSummarySchema>

export const quotaErrorCodeSchema = z.enum([
    'entitlement_inactive',
    'owned_graph_limit',
    'owned_storage_limit',
    'players_per_graph_limit',
    'asset_size_limit',
    'asset_chunk_limit',
    'ownership_transfer_limit',
])

export type QuotaErrorCode = z.infer<typeof quotaErrorCodeSchema>

/** Read by Clients, which may be older than the server: a field they do not know is left out. */
export const quotaErrorResponseSchema = z.object({
    error: z.literal('quota_denied'),
    code: quotaErrorCodeSchema,
    ownerPrincipalId: z.uuid().optional(),
    retryable: z.literal(true),
})

export type QuotaErrorResponse = z.infer<typeof quotaErrorResponseSchema>

export const IDENTITY_STATEMENT_AUDIENCE = 'urn:etherpk:sync-identity'

/**
 * Corporate's statement of one managed identity's standing, pushed to the Sync Server (ADR 0101).
 *
 * The whole state every time, never a delta, and numbered per subject, like an Entitlement: the
 * Sync Server applies the highest revision it has seen and ignores the rest, so a push that is
 * retried late cannot re-ban an account that has since been unbanned. `subject` is the Corporate
 * user id, the same `sub` the Sync Server binds its Principal to.
 *
 * - `disabled`: an administrator banned the account. Sync suspends the Principal.
 * - `deleted`: the account was deleted. Sync retires the Principal and revokes its tokens.
 * - `credentialsRevokedAt`: the last password reset (or the deletion). Sync refuses every
 *   credential issued before it and revokes the access tokens created before it.
 * - `email` and `emailVerified`: the account's address and whether Corporate has verified it,
 *   so an invite can find the account as soon as it verifies, rather than after its next sign-in.
 *   Absent from statements issued before the address was reported.
 */
export const identityStatementSchema = z.strictObject({
    eventId: z.uuid(),
    issuer: httpsUrl,
    audience: z.literal(IDENTITY_STATEMENT_AUDIENCE),
    subject: z.string().min(1).max(256),
    revision: z.int().positive(),
    disabled: z.boolean(),
    deleted: z.boolean(),
    credentialsRevokedAt: z.iso.datetime({ offset: true }).nullable(),
    email: z.email().optional(),
    emailVerified: z.boolean().optional(),
    issuedAt: z.iso.datetime({ offset: true }),
})

export type IdentityStatement = z.infer<typeof identityStatementSchema>
