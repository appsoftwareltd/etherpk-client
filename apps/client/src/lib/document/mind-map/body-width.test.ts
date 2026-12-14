import { describe, expect, it } from 'vitest'

import { bodyMediaWidth, bodyRuns, MAX_MEDIA_WIDTH, PLAYER_WIDTH, UNSIZED_PICTURE_WIDTH } from './body-width'

/** How wide a [[Node]]'s body is drawn for the pictures and players it holds (`body-width.ts`): one rule for the Node at rest and for its editor. */
describe('the width of a Node’s body', () => {
    it('is the Node’s own for words alone', () => {
        expect(bodyMediaWidth([])).toBeNull()
        expect(bodyMediaWidth(['sown in May', '[Guide](../assets/guide.pdf)'])).toBeNull()
    })

    it('is the width a picture’s line gives, or a set width for a picture with none', () => {
        expect(bodyMediaWidth(['![Rows|480](../assets/rows.png)'])).toBe(480)
        expect(bodyMediaWidth(['![Rows](../assets/rows.png)'])).toBe(UNSIZED_PICTURE_WIDTH)
        expect(bodyMediaWidth(['![Rows|640x480](../assets/rows.png)'])).toBe(MAX_MEDIA_WIDTH)
    })

    it('is the widest of its pictures and players, and never past the widest a map draws', () => {
        expect(bodyMediaWidth(['![Rows|200](../assets/rows.png)', 'sown in May', '![Beds|420](../assets/beds.png)'])).toBe(420)
        expect(bodyMediaWidth(['![Rows|2000](../assets/rows.png)'])).toBe(MAX_MEDIA_WIDTH)
        expect(bodyMediaWidth(['![Rain](../assets/rain.mp3)'])).toBe(PLAYER_WIDTH)
        expect(bodyMediaWidth(['![Sowing|480](../assets/sowing.webm)'])).toBe(480)
        expect(bodyMediaWidth(['![Sowing|2000](../assets/sowing.webm)'])).toBe(MAX_MEDIA_WIDTH)
        expect(bodyMediaWidth(['![Rows|200](../assets/rows.png)', '![Rain](../assets/rain.mp3)'])).toBe(PLAYER_WIDTH)
    })

    it('reads a recording’s line inside a code block as code', () => {
        expect(bodyMediaWidth(['```', '![Rain](../assets/rain.mp3)', '```'])).toBeNull()
        expect(bodyRuns(['```', '![Rain](../assets/rain.mp3)', '```']).map((run) => run.media)).toEqual([null])
    })

    it('ends a run at each recording’s line, and keeps the lines left as a run of their own', () => {
        const runs = bodyRuns(['sown in May', '![Rain](../assets/rain.mp3)', 'and again in June'])
        expect(runs.map((run) => run.text)).toEqual(['sown in May\n![Rain](../assets/rain.mp3)', 'and again in June'])
        expect(runs.map((run) => run.media?.media ?? null)).toEqual(['audio', null])
    })
})
