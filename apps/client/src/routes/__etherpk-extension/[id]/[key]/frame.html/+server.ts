/**
 * The page an extension's frames open (ADR 0236), one address for each release. It answers with a
 * policy of its own, written from the release's manifest: sandboxed with no origin, and reaching the
 * hosts the manifest declares and no others. Its one script is the Frame Runtime, which the Client
 * then hands the release's code.
 *
 * The hosts are read from the manifest this server holds for the release the address names: a Built-in
 * Extension's from the build, a directory release's from the release store, which checked it against
 * the hash the directory lists. Never from the address, which a frame can send itself to.
 */
import { readFile } from 'node:fs/promises'

import loaded from 'virtual:etherpk-loaded-extensions'
import { hash, script } from 'virtual:etherpk-extension-frame'

import { readExtensionPackage } from '@appsoftwareltd/etherpk-extension-api'

import { extensionFrameHeaders, extensionFramePage } from '#lib/extensions/frame/frame-policy.js'
import { releaseStore } from '#lib/server/extension-directory/store.js'

import type { RequestHandler } from './$types'

const refused = (status: number, message: string) => Response.json({ message }, { status, headers: { 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; sandbox" } })

/** The package.json of the release `key` of extension `id`, or why there is none. */
async function packageOf(id: string, key: string): Promise<{ ok: true; packageJson: unknown } | { ok: false; status: number; message: string }> {
    const builtIn = loaded.find((extension) => extension.base === `/extensions/${id}/${key}/`)
    if (builtIn) return { ok: true, packageJson: builtIn.packageJson }
    const found = await releaseStore().file(id, key, 'package.json')
    if (!found.ok) return found
    try {
        return { ok: true, packageJson: JSON.parse(await readFile(found.file, 'utf8')) }
    } catch {
        return { ok: false, status: 404, message: 'That release has no package.json that can be read.' }
    }
}

export const GET: RequestHandler = async ({ params, url }) => {
    const found = await packageOf(params.id, params.key)
    if (!found.ok) return refused(found.status, found.message)
    const read = readExtensionPackage(found.packageJson)
    if (!read.ok || read.extension.manifest.id !== params.id) return refused(404, 'That release is not an extension this Client can run.')
    const manifest = read.extension.manifest
    // A release that runs in the page has no frame, and is handed none.
    if (manifest.isolation !== 'frames') return refused(404, `${manifest.displayName} does not run in frames.`)
    return new Response(extensionFramePage(script), {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ...extensionFrameHeaders({ hosts: manifest.hosts ?? [], runtimeHash: hash, clientOrigin: url.origin }),
            'Cache-Control': 'no-cache',
        },
    })
}
