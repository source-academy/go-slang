import {
  ConductorError,
  EvaluatorError,
  EvaluatorRuntimeError,
  EvaluatorSyntaxError,
} from '@sourceacademy/conductor/common'
import { BasicEvaluator } from '@sourceacademy/conductor/runner'

import parser from '../go-virtual-machine-main/virtual-machine/compiler/parser'
import { insertSemicolons } from '../go-virtual-machine-main/virtual-machine/compiler/semicolons'
import {
  SourceFileTokens,
  TokenLocation,
} from '../go-virtual-machine-main/virtual-machine/compiler/tokens'
import {
  compile_tokens,
  CompileError,
} from '../go-virtual-machine-main/virtual-machine/executor'
import { Instruction } from '../go-virtual-machine-main/virtual-machine/executor/instructions'
import { Process } from '../go-virtual-machine-main/virtual-machine/runtime/process'

// In words of 4 bytes.
const HEAP_SIZE = 2 ** 20

/** Hands over each line as soon as the program has finished it. */
class StreamingProcess extends Process {
  private pending = ''

  constructor(
    instructions: Instruction[],
    symbols: (TokenLocation | null)[],
    private readonly send: (line: string) => void,
  ) {
    super(instructions, HEAP_SIZE, symbols, true, false, false)
  }

  override print(text: string) {
    const lines = (this.pending + text).split('\n')
    this.pending = lines.pop() as string
    lines.forEach(this.send)
  }

  /** Hands over a last line that has no newline. */
  flush() {
    if (this.pending) this.send(this.pending)
    this.pending = ''
  }
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Compiles each chunk as a whole program and runs it. */
export default class GoEvaluator extends BasicEvaluator {
  // Errors are sent here: BasicEvaluator only logs what evaluateChunk throws.
  async evaluateChunk(chunk: string): Promise<undefined> {
    let tokens: SourceFileTokens
    try {
      tokens = parser.parse(insertSemicolons(chunk)) as SourceFileTokens
    } catch (e) {
      const start = (e as { location?: TokenLocation }).location?.start
      return this.fail(
        new EvaluatorSyntaxError(messageOf(e), start?.line, start?.column),
      )
    }

    let compiled: ReturnType<typeof compile_tokens>
    try {
      compiled = compile_tokens(tokens)
    } catch (e) {
      const start = (e as Partial<CompileError>).sourceLocation?.start
      return this.fail(
        new EvaluatorError(messageOf(e), start?.line, start?.column),
      )
    }

    try {
      const process = new StreamingProcess(
        compiled.instructions,
        compiled.symbols,
        (line) => this.conductor.sendOutput(line),
      )
      const { errorMessage } = process.start()
      process.flush()
      if (errorMessage) this.fail(new EvaluatorRuntimeError(errorMessage))
    } catch (e) {
      this.fail(new EvaluatorRuntimeError(messageOf(e)))
    }
    return undefined
  }

  private fail(error: ConductorError): undefined {
    this.conductor.sendError(error)
    return undefined
  }
}
