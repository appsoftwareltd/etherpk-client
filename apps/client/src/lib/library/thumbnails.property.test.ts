import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { GraphFile } from '#lib/storage/graph-files.js'

import { createThumbnails, type ThumbnailCache } from './thumbnails'

const runs = Number(process.env.LIBRARY_FUZZ_RUNS ?? 150)
const seed = 20261207

/** A graph's files: some with a picture on the server, some too large to read, some of a kind with none. */
const fileArb = fc.record({
    n: fc.integer({ min: 0, max: 11 }),
    ext: fc.constantFrom('png', 'pdf', 'epub', 'webm', 'flac', 'txt'),
    onServer: fc.boolean(),
    large: fc.boolean(),
})
const toFile = ({ n, ext, onServer, large }: { n: number; ext: string; onServer: boolean; large: boolean }): GraphFile => ({
    id: `id-${n}-${ext}`,
    ref: `../assets/x.id-${n}-${ext}.${ext}`,
    name: `file-${n}.${ext}`,
    size: large ? 5000 : 100,
    ...(onServer ? { hasThumbnail: true } : {}),
})

describe('thumbnails, over many orders of asking', () => {
    it('reads or draws each file at most once, answers every ask for a file the same, and never reads a file that is too large or has no picture', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(fileArb, { minLength: 1, maxLength: 40 }), fc.boolean(), async (asks, synced) => {
                // One description for each file: the first ask of an id decides what the file is.
                const files = new Map<string, GraphFile>()
                for (const ask of asks) {
                    const made = toFile(ask)
                    if (!files.has(made.id)) files.set(made.id, made)
                }
                const order = asks.map((ask) => files.get(toFile(ask).id)!)

                const kept = new Map<string, Blob | null>()
                const cache: ThumbnailCache = { get: async (key) => kept.get(key), put: async (key, blob) => void kept.set(key, blob) }
                const drawn = new Map<string, number>()
                const serverReads = new Map<string, number>()
                const thumbnails = createThumbnails({
                    cache,
                    maxDrawBytes: 1000,
                    gather: () => Promise.resolve(),
                    resolve: async (file) => `blob:${file.id}`,
                    draw: async (_kind, url) => {
                        drawn.set(url, (drawn.get(url) ?? 0) + 1)
                        return new Blob([`drawn ${url}`])
                    },
                    ...(synced
                        ? {
                              remote: {
                                  read: async (ids) => {
                                      for (const id of ids) serverReads.set(id, (serverReads.get(id) ?? 0) + 1)
                                      return new Map(ids.map((id) => [id, new Blob([`server ${id}`])]))
                                  },
                                  store: async () => {},
                              },
                          }
                        : {}),
                })

                const answers = await Promise.all(order.map((file) => thumbnails.get(file)))

                for (const count of drawn.values()) expect(count).toBe(1)
                for (const count of serverReads.values()) expect(count).toBe(1)
                const byFile = new Map<string, Blob | null>()
                for (const [at, file] of order.entries()) {
                    if (byFile.has(file.id)) expect(answers[at]).toBe(byFile.get(file.id))
                    else byFile.set(file.id, answers[at])

                    const hasPicture = /\.(png|pdf|epub|webm)$/.test(file.name)
                    const fromServer = synced && file.hasThumbnail === true
                    const tooLarge = (file.size ?? 0) > 1000
                    if (!hasPicture) expect(answers[at]).toBeNull()
                    else if (fromServer) expect(await answers[at]!.text()).toBe(`server ${file.id}`)
                    else if (tooLarge) expect(answers[at]).toBeNull()
                    else expect(await answers[at]!.text()).toBe(`drawn blob:${file.id}`)
                    if (!hasPicture || fromServer || tooLarge) expect(drawn.has(`blob:${file.id}`)).toBe(false)
                }
            }),
            { numRuns: runs, seed },
        )
    })
})
