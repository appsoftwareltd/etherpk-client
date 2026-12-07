/**
 * FSRS-6, the scheduler that decides when a Flashcard comes back for Review.
 *
 * Our own module, written from the published formulas (the FSRS algorithm wiki, cross-checked
 * against fsrs-rs, py-fsrs and ts-fsrs) and tested against their published vectors in
 * `fsrs.test.ts`. It is the model Anki ships: 21 weights, a closed-form interval, whole days.
 *
 * Two layers:
 * - The model: a Flashcard's memory is a stability S (days until the chance of recall falls to
 *   90%) and a difficulty D (1 to 10). Each Review moves both, by formulas that depend on the
 *   answer and on the whole local days since the last Review (`days.ts`).
 * - The scheduler: a new Flashcard goes through two short learning steps (1 and 10 minutes) before
 *   its first interval in days, and one forgotten in review goes through a relearning step (10
 *   minutes), as Anki and ts-fsrs do it. In review, the interval is the number of days until the
 *   chance of recall falls to the desired retention, rounded, spread a little by fuzz so Flashcards
 *   learnt together do not keep coming back together, and capped at 100 years.
 *
 * The state is plain JSON, kept in the person's Review History and synced, so it holds numbers
 * only and carries a model version, `v`, for a later model (FSRS-7) to read and replace.
 */
import { localDay, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, startOfLocalDay } from './days'

/** The four answers: 1 Again (forgotten), 2 Hard, 3 Good, 4 Easy. Hard is a pass. */
export type Rating = 1 | 2 | 3 | 4
export const RATINGS: readonly Rating[] = [1, 2, 3, 4]

export type FlashcardPhase = 'new' | 'learning' | 'review' | 'relearning'
const PHASES: readonly FlashcardPhase[] = ['new', 'learning', 'review', 'relearning']

/** One Flashcard's schedule, as the Review History stores it. */
export interface FlashcardState {
    /** Model version, so a later model can tell this state from its own. */
    v: 1
    phase: FlashcardPhase
    /** Days until the chance of recall falls to 90%; 0 while new. */
    stability: number
    /** 1 (easy) to 10 (hard); 0 while new. */
    difficulty: number
    /** Learning and relearning: the moment the next step is due. Review: local midnight starting the due day. */
    due: number
    /** The moment of the last Review, or null while new. */
    lastReview: number | null
    /** Index into the learning or relearning steps; 0 in review. */
    step: number
    reps: number
    /** Times forgotten in review. */
    lapses: number
}

/** FSRS-6's default weights, w0 to w20, as fsrs-rs, py-fsrs, ts-fsrs and Anki ship them. */
export const FSRS6_DEFAULT_WEIGHTS: readonly number[] = Object.freeze([
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629,
    1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
])

export const MINIMUM_STABILITY = 0.001
export const MAXIMUM_STABILITY = 36500
/** 100 years: the longest interval, as in Anki. Fixed, not a setting. */
export const MAXIMUM_INTERVAL_DAYS = 36500
export const MINIMUM_DESIRED_RETENTION = 0.7
export const MAXIMUM_DESIRED_RETENTION = 0.99
/** Fixed, not settings: short enough to finish in one sitting, as Anki advises. */
export const LEARNING_STEPS_MS: readonly number[] = Object.freeze([MS_PER_MINUTE, 10 * MS_PER_MINUTE])
export const RELEARNING_STEPS_MS: readonly number[] = Object.freeze([10 * MS_PER_MINUTE])

export interface SchedulerOptions {
    /** The chance of recall to schedule at, 0.7 to 0.99. */
    readonly desiredRetention: number
    /** 21 FSRS-6 weights. */
    readonly weights: readonly number[]
    /**
     * The Flashcard's id, which with its review count seeds the fuzz, so every device draws the
     * same interval for the same Review and each later Review draws anew. Null for no fuzz.
     */
    readonly fuzzSeed: string | null
}

export const DEFAULT_OPTIONS: SchedulerOptions = Object.freeze({
    desiredRetention: 0.9,
    weights: FSRS6_DEFAULT_WEIGHTS,
    fuzzSeed: null,
})

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

export interface Memory {
    readonly stability: number
    readonly difficulty: number
}

const clamp = (value: number, lowest: number, highest: number) => Math.min(highest, Math.max(lowest, value))

/** The forgetting curve's factor, chosen so that recall after S days is exactly 90%. */
const curveFactor = (w: readonly number[]) => 0.9 ** (-1 / w[20]) - 1

/** The chance of recall `elapsedDays` after a Review that left stability `stability`. */
export function forgettingCurve(elapsedDays: number, stability: number, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    return (1 + (curveFactor(w) * elapsedDays) / stability) ** -w[20]
}

/** The days until recall falls to `desiredRetention`: the forgetting curve solved for time, unrounded. */
export function nextIntervalDays(desiredRetention: number, stability: number, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    return (stability / curveFactor(w)) * (desiredRetention ** (-1 / w[20]) - 1)
}

/** A new Flashcard's difficulty for its first answer, before it is clamped to 1..10. */
export function initialDifficulty(rating: Rating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    return w[4] - Math.exp(w[5] * (rating - 1)) + 1
}

/**
 * Difficulty after a Review: moved by the answer, less the closer it is to 10 (linear damping),
 * then drawn a little toward the difficulty of a first Easy (mean reversion; that target is not
 * clamped in FSRS-6), then clamped to 1..10.
 */
export function nextDifficulty(difficulty: number, rating: Rating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    const damped = difficulty + (-w[6] * (rating - 3) * (10 - difficulty)) / 9
    return clamp(w[7] * initialDifficulty(4, w) + (1 - w[7]) * damped, 1, 10)
}

/** Stability after a pass on a later day: grows more when D is low, S is low and recall was unlikely. */
export function stabilityAfterSuccess(difficulty: number, stability: number, recall: number, rating: Rating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    const hardPenalty = rating === 2 ? w[15] : 1
    const easyBonus = rating === 4 ? w[16] : 1
    const growth = Math.exp(w[8]) * (11 - difficulty) * stability ** -w[9] * (Math.exp((1 - recall) * w[10]) - 1)
    return stability * (1 + growth * hardPenalty * easyBonus)
}

/** Stability after a lapse on a later day, never above the stability before it. */
export function stabilityAfterLapse(difficulty: number, stability: number, recall: number, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    const relearnt = w[11] * difficulty ** -w[12] * ((stability + 1) ** w[13] - 1) * Math.exp((1 - recall) * w[14])
    return Math.min(relearnt, stability / Math.exp(w[17] * w[18]))
}

/** Stability after a second Review on the same local day. A pass never lowers it. */
export function shortTermStability(stability: number, rating: Rating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    const increase = Math.exp(w[17] * (rating - 3 + w[18])) * stability ** -w[19]
    return stability * (rating >= 2 ? Math.max(increase, 1) : increase)
}

/**
 * Memory after one Review. `memory` null is a first Review. The difficulty used by the stability
 * formulas is the one before this Review; stability is clamped to [0.001, 36500].
 */
export function nextMemory(memory: Memory | null, elapsedDays: number, rating: Rating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): Memory {
    if (memory === null) {
        return { stability: clamp(w[rating - 1], MINIMUM_STABILITY, MAXIMUM_STABILITY), difficulty: clamp(initialDifficulty(rating, w), 1, 10) }
    }
    const { stability, difficulty } = memory
    let next: number
    if (elapsedDays === 0) next = shortTermStability(stability, rating, w)
    else {
        const recall = forgettingCurve(elapsedDays, stability, w)
        next = rating === 1 ? stabilityAfterLapse(difficulty, stability, recall, w) : stabilityAfterSuccess(difficulty, stability, recall, rating, w)
    }
    return { stability: clamp(next, MINIMUM_STABILITY, MAXIMUM_STABILITY), difficulty: nextDifficulty(difficulty, rating, w) }
}

// ---------------------------------------------------------------------------------------------
// Intervals and fuzz
// ---------------------------------------------------------------------------------------------

/** How far fuzz may move an interval: 15% of the part from 2.5 to 7 days, 10% to 20, 5% beyond. */
const FUZZ_RANGES = [
    { start: 2.5, end: 7, factor: 0.15 },
    { start: 7, end: 20, factor: 0.1 },
    { start: 20, end: Number.POSITIVE_INFINITY, factor: 0.05 },
] as const

/**
 * A whole-day interval made ready to schedule: capped at `maximum`, moved by fuzz when `fuzz` (a
 * draw in [0, 1)) is given and the interval is 2.5 days or more, and held within
 * [`minimum`, `maximum`]. The fuzz range is drawn on evenly; `minimum` wins over the range, and
 * `maximum` over `minimum`.
 */
export function constrainInterval(days: number, fuzz: number | null, minimum: number, maximum: number): number {
    const capped = Math.min(days, maximum)
    let lower = capped
    let upper = capped
    if (fuzz !== null && capped >= 2.5) {
        let delta = 1
        for (const range of FUZZ_RANGES) delta += range.factor * Math.max(Math.min(capped, range.end) - range.start, 0)
        lower = Math.max(2, Math.round(capped - delta))
        upper = Math.min(Math.round(capped + delta), maximum)
    }
    lower = clamp(lower, minimum, maximum)
    upper = clamp(upper, minimum, maximum)
    if (fuzz === null) return lower
    // `fuzz × (upper − lower + 1)` can round up to the whole count for a draw within about 1e-15
    // of 1, which would land a day past `upper`; the `min` keeps the draw in its range.
    return Math.min(upper, Math.floor(lower + fuzz * (upper - lower + 1)))
}

/**
 * A draw in [0, 1) that depends only on `seed`: FNV-1a over the string's UTF-16 code units, then
 * MurmurHash3's finaliser, whose mixing spreads seeds that differ in one character (`…:3`, `…:4`)
 * over the whole range.
 */
export function fuzzFactor(seed: string): number {
    let hash = 0x811c9dc5
    for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193)
    hash ^= hash >>> 16
    hash = Math.imul(hash, 0x85ebca6b)
    hash ^= hash >>> 13
    hash = Math.imul(hash, 0xc2b2ae35)
    hash ^= hash >>> 16
    return (hash >>> 0) / 0x1_0000_0000
}

// ---------------------------------------------------------------------------------------------
// The scheduler
// ---------------------------------------------------------------------------------------------

/** A Flashcard's state before its first Review: what "forget this Flashcard" goes back to. */
export function newFlashcardState(): FlashcardState {
    return { v: 1, phase: 'new', stability: 0, difficulty: 0, due: 0, lastReview: null, step: 0, reps: 0, lapses: 0 }
}

const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0
const isBetween = (value: unknown, lowest: number, highest: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= lowest && value <= highest

/** Whether `value` is a state this model wrote: for a record read back from storage or another device. */
export function isFlashcardState(value: unknown): value is FlashcardState {
    if (typeof value !== 'object' || value === null) return false
    const state = value as Record<string, unknown>
    if (state.v !== 1 || !PHASES.includes(state.phase as FlashcardPhase)) return false
    if (!isCount(state.step) || !isCount(state.reps) || !isCount(state.lapses) || !Number.isFinite(state.due)) return false
    if (state.phase === 'new') return state.stability === 0 && state.difficulty === 0 && state.lastReview === null
    return (
        isBetween(state.stability, MINIMUM_STABILITY, MAXIMUM_STABILITY) &&
        isBetween(state.difficulty, 1, 10) &&
        Number.isFinite(state.lastReview)
    )
}

/** Where one answer leads: a (re)learning step after a delay, or null for review. */
type Destination = { phase: 'learning' | 'relearning'; step: number; delay: number } | null

/**
 * Where each answer leads from (re)learning step `step`. Again goes back to the first step; Hard
 * repeats the step, and on the first step waits between Again's and Good's delays (half as long
 * again when there is one step; Anki's documented rule); Good moves to the next step, or past the
 * last to review; Easy goes to review at once.
 */
function stepDestinations(phase: 'learning' | 'relearning', steps: readonly number[], step: number): Record<Rating, Destination> {
    const hardDelay = step > 0 ? steps[step] : steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[0] * 1.5
    return {
        1: { phase, step: 0, delay: steps[0] },
        2: { phase, step, delay: hardDelay },
        3: step + 1 < steps.length ? { phase, step: step + 1, delay: steps[step + 1] } : null,
        4: null,
    }
}

function destinations(state: FlashcardState | null): Record<Rating, Destination> {
    if (state === null || state.phase === 'new') return stepDestinations('learning', LEARNING_STEPS_MS, 0)
    if (state.phase === 'review') return { 1: { phase: 'relearning', step: 0, delay: RELEARNING_STEPS_MS[0] }, 2: null, 3: null, 4: null }
    const steps = state.phase === 'learning' ? LEARNING_STEPS_MS : RELEARNING_STEPS_MS
    // A step past the end (a later release with fewer steps) is read as the last one.
    return stepDestinations(state.phase, steps, Math.min(state.step, steps.length - 1))
}

function assertOptions(options: SchedulerOptions): void {
    const retention = options.desiredRetention
    if (!(retention >= MINIMUM_DESIRED_RETENTION && retention <= MAXIMUM_DESIRED_RETENTION)) {
        throw new RangeError(`Desired retention must be from ${MINIMUM_DESIRED_RETENTION} to ${MAXIMUM_DESIRED_RETENTION}, not ${retention}.`)
    }
    if (options.weights.length !== 21 || !options.weights.every(Number.isFinite)) {
        throw new RangeError(`FSRS-6 needs 21 finite weights, not ${options.weights.length}.`)
    }
}

/** The state each of the four answers would leave, so the buttons' labels and the answer agree. */
function outcomes(state: FlashcardState | null, now: number, options: SchedulerOptions): Record<Rating, FlashcardState> {
    assertOptions(options)
    if (state !== null && !isFlashcardState(state)) throw new TypeError('Not a Flashcard state this scheduler can read.')
    const w = options.weights
    const first = state === null || state.phase === 'new'
    const today = localDay(now)
    // A clock set back, or a move to a zone behind, could make this negative: count it as the same day.
    const elapsed = first ? 0 : Math.max(0, today - localDay(state.lastReview!))
    const prior: Memory | null = first ? null : { stability: state.stability, difficulty: state.difficulty }
    const reps = first ? 0 : state.reps
    const lapses = first ? 0 : state.lapses
    const leadsTo = destinations(state)
    const fuzz = options.fuzzSeed === null ? null : fuzzFactor(`${options.fuzzSeed}:${reps}`)

    const result = {} as Record<Rating, FlashcardState>
    // Answers that go to review get intervals in order, each at least a day longer than the one
    // before (Hard < Good < Easy), after fuzz too. Fuzz may not take an interval that was longer
    // than the days since the last Review back to that many days or fewer (Anki's rule).
    let previousDays = 0
    for (const rating of RATINGS) {
        const memory = nextMemory(prior, elapsed, rating, w)
        const destination = leadsTo[rating]
        const common = {
            v: 1 as const,
            stability: memory.stability,
            difficulty: memory.difficulty,
            lastReview: now,
            reps: reps + 1,
            lapses: lapses + (rating === 1 && state?.phase === 'review' ? 1 : 0),
        }
        if (destination !== null) {
            result[rating] = { ...common, phase: destination.phase, step: destination.step, due: now + destination.delay }
            continue
        }
        const ideal = Math.max(1, Math.round(nextIntervalDays(options.desiredRetention, memory.stability, w)))
        const minimum = Math.max(previousDays + 1, ideal > elapsed ? elapsed + 1 : 1)
        const days = constrainInterval(ideal, fuzz, minimum, MAXIMUM_INTERVAL_DAYS)
        previousDays = days
        result[rating] = { ...common, phase: 'review', step: 0, due: startOfLocalDay(today + days) }
    }
    return result
}

function assertRating(rating: Rating): void {
    if (!RATINGS.includes(rating)) throw new RangeError(`A rating is 1, 2, 3 or 4, not ${rating}.`)
}

/** The state after answering `rating` at `now`. `state` null (or in the new phase) is a first Review. */
export function schedule(state: FlashcardState | null, rating: Rating, now: number, options: SchedulerOptions = DEFAULT_OPTIONS): FlashcardState {
    assertRating(rating)
    return outcomes(state, now, options)[rating]
}

/**
 * How long each answer puts the Flashcard away, in ms, for the labels on the four buttons. A
 * (re)learning step is its delay. An interval in days is whole days of 24 hours, though the
 * Flashcard is due at the local midnight starting its due day: a 1-day interval at 23:50 is due in
 * 10 minutes, and its button says "1 day".
 */
export function previewIntervals(state: FlashcardState | null, now: number, options: SchedulerOptions = DEFAULT_OPTIONS): Record<Rating, number> {
    const next = outcomes(state, now, options)
    const span = (after: FlashcardState) => (after.phase === 'review' ? (localDay(after.due) - localDay(now)) * MS_PER_DAY : after.due - now)
    return { 1: span(next[1]), 2: span(next[2]), 3: span(next[3]), 4: span(next[4]) }
}

/** The chance of recalling the Flashcard at `now`, counting whole local days; 0 if never reviewed. */
export function retrievability(state: FlashcardState, now: number, weights: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
    if (state.phase === 'new' || state.lastReview === null) return 0
    return forgettingCurve(Math.max(0, localDay(now) - localDay(state.lastReview)), state.stability, weights)
}

/**
 * Whether the Flashcard is due at `now`. A step is due from its moment; a review from the start
 * of its due day in the zone the person is in now. A new Flashcard is never due: it waits for the
 * day's allowance of new ones (`queue.ts`).
 */
export function isDue(state: FlashcardState, now: number): boolean {
    if (state.phase === 'new') return false
    if (state.phase === 'review') return localDay(state.due) <= localDay(now)
    return state.due <= now
}

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

const UNITS = [
    { ms: MS_PER_MINUTE, one: 'minute', many: 'minutes', below: 60 },
    { ms: MS_PER_HOUR, one: 'hour', many: 'hours', below: 24 },
    { ms: MS_PER_DAY, one: 'day', many: 'days', below: 30 },
    { ms: 30 * MS_PER_DAY, one: 'month', many: 'months', below: 12 },
    { ms: 365 * MS_PER_DAY, one: 'year', many: 'years', below: Number.POSITIVE_INFINITY },
] as const

/**
 * A span as a button label: "1 minute", "5.5 minutes", "3 days", "2 months", "1.5 years". The
 * largest unit the span reaches, to one decimal place without a trailing ".0"; a value that rounds
 * up to the next unit is named in it ("1 hour", not "60 minutes").
 */
export function formatInterval(ms: number): string {
    if (!(ms >= 0) || !Number.isFinite(ms)) throw new RangeError(`An interval is a span of 0 ms or more, not ${ms}.`)
    if (ms < MS_PER_MINUTE) return 'under a minute'
    for (const unit of UNITS) {
        const value = Math.round((ms / unit.ms) * 10) / 10
        if (value < unit.below) return `${value} ${value === 1 ? unit.one : unit.many}`
    }
    throw new Error('Unreachable: the last unit has no upper limit.')
}
