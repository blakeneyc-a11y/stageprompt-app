export type ScriptErrorCode =
  | 'password' | 'empty' | 'too_big' | 'unsupported' | 'broken' | 'needs_claude' | 'not_a_script'
  | 'key' | 'credit' | 'busy' | 'offline' | 'refused' | 'failed' | 'cancelled'

/** Every error the importer throws on purpose. `message` is written to be shown as it is. */
export class ScriptError extends Error {
  constructor(readonly code: ScriptErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'ScriptError'
  }
}
