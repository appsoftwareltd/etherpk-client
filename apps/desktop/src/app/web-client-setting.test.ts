import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readWebClientSetting, WEB_CLIENT_VARIABLE } from './web-client-setting.ts'

let dir: string
let file: string
let logged: string[]
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'etherpk-web-client-'))
    file = join(dir, 'settings.json')
    logged = []
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const read = (env: Record<string, string | undefined> = {}) => readWebClientSetting({ env, file, log: (message) => { logged.push(message) } })

describe('readWebClientSetting', () => {
    it('is nothing with no file and no variable', async () => {
        expect(await read()).toEqual({ origin: null, problem: null })
    })

    it('reads webClient from the settings file, as an origin', async () => {
        await writeFile(file, JSON.stringify({ syncServer: 'https://sync.example.test', webClient: 'https://notes.example.test/' }))
        expect(await read()).toEqual({ origin: 'https://notes.example.test', problem: null })
    })

    it('takes the variable before the file', async () => {
        await writeFile(file, JSON.stringify({ webClient: 'https://file.example.test' }))
        expect(await read({ [WEB_CLIENT_VARIABLE]: 'https://env.example.test' })).toEqual({ origin: 'https://env.example.test', problem: null })
    })

    it('tells of an address that is not a web Client’s, and uses none', async () => {
        await writeFile(file, JSON.stringify({ webClient: 'http://notes.example.test' }))
        expect(await read()).toEqual({ origin: null, problem: { from: `webClient in ${file}`, value: 'http://notes.example.test' } })
        expect(logged).toHaveLength(1)
        expect(await read({ [WEB_CLIENT_VARIABLE]: 'https://notes.example.test/dashboard' })).toEqual({ origin: null, problem: { from: WEB_CLIENT_VARIABLE, value: 'https://notes.example.test/dashboard' } })
    })

    it('leaves a file that is not JSON to the Sync Server’s setting to tell of', async () => {
        await writeFile(file, '{ not json')
        expect(await read()).toEqual({ origin: null, problem: null })
    })
})
