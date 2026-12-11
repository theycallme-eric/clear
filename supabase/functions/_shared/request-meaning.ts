/**
 * V4 TASK-007 (REQ-007, with TASK-005's mapping) — what a composed request
 * meant, recorded with the workout in TASK-002's `request_meaning` document.
 *
 * Emitted only now that it is true: since TASK-009 lifting ignores intensity in
 * the prompt, and since TASK-007 no code derives a lifting number from it, so
 * `intensity_meaning: 'conditioning_demand'` describes the composition. The
 * document carries the resolved Balanced program, where it came from
 * (`programSourceOf`: the setup defaults, or a stored Balanced preference),
 * explicit Recovery as its own fact, and the composition policy version.
 *
 * **Gated by the reader**, as TASK-002's release order requires: only a caller
 * whose Accept named the 4.3.0 reader (`readsV4Shapes`) receives it, and only
 * for that caller is the profile's provenance read at all — every 4.2.0 caller
 * gets exactly the acceptance it always did, with no profile read. The client
 * then saves it with the session through `persist_session` (migration 31).
 *
 * "No applied conditioning effect" needs no second field: the v1 document — and
 * the database CHECK that mirrors it — allows only `conditioning_demand`, and a
 * session whose saved composition holds no conditioning section had that
 * demand applied to nothing. `src/state/conditioning-intensity.ts` reads it so.
 */
import { ErrorCode, ok, type AppError, type Result } from '../../../src/state/errors.ts'
import {
  programSourceOf,
  requestMeaningFor,
  type ProgramProvenance,
  type ResolvedProgram,
} from '../../../src/state/program.ts'
import {
  contractVersionFor,
  parseBoundary,
  readsV4Shapes,
  sessionAcceptanceSchema,
  type RequestMeaning,
  type SessionAcceptance,
} from '../../../src/state/schemas.ts'

/**
 * The meaning a reader of `readerContract` is sent, or null for any reader
 * that does not read the V4 shapes.
 */
export function requestMeaningForReader(
  readerContract: string,
  program: ResolvedProgram,
  provenance: ProgramProvenance | null,
  policyVersion: string,
): RequestMeaning | null {
  if (!readsV4Shapes(readerContract)) return null
  return requestMeaningFor(program, programSourceOf(provenance), policyVersion)
}

/**
 * The acceptance with its meaning, re-parsed and stamped with the smallest
 * contract that reads it. A null meaning is the acceptance unchanged.
 */
export function withRequestMeaning(
  acceptance: SessionAcceptance,
  meaning: RequestMeaning | null,
): Result<SessionAcceptance, AppError> {
  if (meaning === null) return ok(acceptance)
  const next = { ...acceptance, request_meaning: meaning }
  return parseBoundary(
    sessionAcceptanceSchema,
    { ...next, contract_version: contractVersionFor(next) },
    { code: ErrorCode.VALIDATION_CONSTRAINT },
  )
}
