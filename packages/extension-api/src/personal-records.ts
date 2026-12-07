/**
 * [[Personal Records]]: an extension's records for the open graph that belong to the person who
 * made them, such as a [[Review History]]. They follow the person to their other devices with the
 * graph, and EtherPK does not show them to the graph's other Members. Unlike `personStorage`, which
 * follows the person across every graph, and `records`, which never leaves the device.
 *
 * Records are kept in named collections. On a synced graph each collection is a private document
 * of the person's, sealed like the graph's documents and listed nowhere, so the Headless Client
 * never reads one. On a graph kept in a folder each is a file under `etherpk/`. An Export and a
 * Local Mirror carry the exporting person's collections.
 *
 * Two of the person's devices that write while apart merge record by record: a key written on both
 * keeps one of the two values, the same one on every device, and a removal takes away only the value
 * the removing device had seen. A protocol that needs "the later one wins" writes keys of its own
 * per device.
 */

/**
 * What changed in a collection.
 *
 * @beta
 */
export interface PersonalRecordsChange {
    /** The keys whose records were set or removed. */
    keys: string[]
    /** True when the change arrived from another of the person's devices, or from the folder. */
    remote: boolean
}

/**
 * One collection of records, open. Reads answer at once from what the device holds.
 *
 * @beta
 */
export interface PersonalRecordCollection {
    /** The collection's name. */
    readonly name: string
    /** The record under `key`, or undefined when there is none. */
    get<T>(key: string): T | undefined
    /** Every key in the collection, in no particular order. */
    keys(): string[]
    /**
     * Keep a record under `key`: letters, digits, `.`, `_`, `:` and `-`, at most 200 of them. The
     * value must survive `JSON.stringify` and its JSON is at most 64 KB. Throws when the key or the
     * value is not one of those, or when the records cannot be kept ({@link ExtensionPersonalRecords.problem}).
     */
    set(key: string, value: unknown): void
    /** Remove the record under `key`. */
    remove(key: string): void
    /** Make several writes as one change, which other devices receive together. */
    transact(change: () => void): void
    /** Called after each change, local or remote. Returns the unsubscribe. */
    subscribe(listener: (change: PersonalRecordsChange) => void): () => void
    /**
     * Resolves once every write so far has been saved on the device. Await it after a change that
     * must not be lost if the page closes straight after. In a graph folder a save can fail (the
     * folder cannot be written): `flush` still resolves, the writes are kept, further writes
     * throw the reason, and the next `flush` tries the save again.
     */
    flush(): Promise<void>
    /** Let go of the collection. Writes already made are kept. */
    close(): void
}

/**
 * The extension's [[Personal Records]] for the open graph.
 *
 * @beta
 */
export interface ExtensionPersonalRecords {
    /**
     * Why records cannot be kept in this graph, in words to show the person, or null when they can.
     * A synced graph opened with no account behind it has no person to keep them for.
     */
    problem(): string | null
    /**
     * Open a collection by name, creating it on the first write: letters, digits, `.`, `_` and `-`,
     * at most 64 of them. Resolves once the device's copy has been read; it never waits for the
     * network. Rejects for a name that is not one of those.
     */
    open(name: string): Promise<PersonalRecordCollection>
    /**
     * The names of the collections the person has in this graph, sorted. Rejects when they cannot
     * be listed (a graph folder that cannot be read), so no answer is ever taken for "none".
     */
    names(): Promise<string[]>
    /** Delete a collection and every record in it, on every one of the person's devices. */
    delete(name: string): Promise<void>
}
