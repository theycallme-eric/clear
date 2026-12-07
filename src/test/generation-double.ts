/**
 * A `GenerationClient` whose answers a test controls, one call at a time.
 *
 * Deliberately not auto-resolving: everything GEN-03's state machine claims is
 * about the window while a call is in flight — the second click that must not
 * start a second call, the cancel that must drop the answer still to come — and
 * a double that resolves immediately has no such window to test in.
 */
import type {
  GenerationClient,
  GenerationError,
  GenerationInput,
  GenerationStage,
  SectionRegenerationInput,
  SectionSwapInput,
} from '../data/generation'
import { err, ok, type Result } from '../state/errors'
import type {
  GenerationSuccess,
  SectionRegenerationSuccess,
  SessionAcceptance,
  SwapSuccess,
} from '../state/schemas'
import { makeSessionAcceptance } from './factories'

type Answer = Result<GenerationSuccess, GenerationError>
type SwapAnswer = Result<SwapSuccess, GenerationError>
type RegenerationAnswer = Result<SectionRegenerationSuccess, GenerationError>

export interface FakeGenerationClient extends GenerationClient {
  /** Every input handed to `generate`, in order. */
  readonly calls: readonly GenerationInput[]
  /** How many calls have not been answered yet. */
  readonly outstanding: number
  /** Answers the oldest unanswered call with a workout. */
  succeed(options?: { acceptance?: SessionAcceptance; requestId?: string }): void
  /** Answers the oldest unanswered call with a typed error. */
  fail(error: GenerationError): void
  /**
   * Reports a stage on the oldest unanswered call, the way the real client
   * reports one: as the work begins, on a call still in flight. Deliberately
   * driven rather than replayed on a timer — a stage sequence a double invents
   * is exactly the decorative progress GEN-05 must not have.
   */
  reachStage(stage: GenerationStage): void

  // ── REV-02's swap, on the same seam and with the same discipline ──

  /** Every input handed to `swapSection`, in order. */
  readonly swaps: readonly SectionSwapInput[]
  /** How many swap calls have not been answered yet. */
  readonly swapsOutstanding: number
  /** Answers the oldest unanswered swap with the revisions a test supplies. */
  succeedSwap(success: SwapSuccess): void
  /** Answers the oldest unanswered swap with a typed error. */
  failSwap(error: GenerationError): void

  // ── V4 TASK-016: a section regenerated on Review, on the same seam ──

  /** Every input handed to `regenerateSection`, in order. */
  readonly regenerations: readonly SectionRegenerationInput[]
  /** Answers the oldest unanswered regeneration with the revised composition. */
  succeedRegeneration(success: SectionRegenerationSuccess): void
  /** Answers the oldest unanswered regeneration with a typed error. */
  failRegeneration(error: GenerationError): void
}

export function createFakeGenerationClient(): FakeGenerationClient {
  const calls: GenerationInput[] = []
  const waiting: ((answer: Answer) => void)[] = []
  const observers: ((stage: GenerationStage) => void)[] = []
  const swaps: SectionSwapInput[] = []
  const swapsWaiting: ((answer: SwapAnswer) => void)[] = []
  const regenerations: SectionRegenerationInput[] = []
  const regenerationsWaiting: ((answer: RegenerationAnswer) => void)[] = []
  const answerRegeneration = (value: RegenerationAnswer) => {
    const settle = regenerationsWaiting.shift()
    if (settle === undefined) {
      throw new Error('the generation double was answered a regeneration with nothing in flight')
    }
    settle(value)
  }

  const answer = (value: Answer) => {
    const settle = waiting.shift()
    observers.shift()
    if (settle === undefined) {
      throw new Error('the generation double was answered with nothing in flight')
    }
    settle(value)
  }

  const answerSwap = (value: SwapAnswer) => {
    const settle = swapsWaiting.shift()
    if (settle === undefined) {
      throw new Error('the generation double was answered a swap with nothing in flight')
    }
    settle(value)
  }

  return {
    calls,
    swaps,
    regenerations,
    regenerateSection(input) {
      regenerations.push(input)
      return new Promise<RegenerationAnswer>((resolve) => regenerationsWaiting.push(resolve))
    },
    succeedRegeneration(success) {
      answerRegeneration(ok(success))
    },
    failRegeneration(error) {
      answerRegeneration(err(error))
    },
    get swapsOutstanding() {
      return swapsWaiting.length
    },
    swapSection(input) {
      swaps.push(input)
      return new Promise<SwapAnswer>((resolve) => swapsWaiting.push(resolve))
    },
    succeedSwap(success) {
      answerSwap(ok(success))
    },
    failSwap(error) {
      answerSwap(err(error))
    },
    get outstanding() {
      return waiting.length
    },
    generate(input, options = {}) {
      calls.push(input)
      observers.push(options.onStage ?? (() => undefined))
      return new Promise<Answer>((resolve) => waiting.push(resolve))
    },
    succeed(options = {}) {
      answer(
        ok({
          requestId: options.requestId ?? 'req_test_generation',
          acceptance: options.acceptance ?? makeSessionAcceptance(),
        }),
      )
    },
    fail(error) {
      answer(err(error))
    },
    reachStage(stage) {
      const observer = observers[0]
      if (observer === undefined) {
        throw new Error('the generation double reached a stage with nothing in flight')
      }
      observer(stage)
    },
  }
}
