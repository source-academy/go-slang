import parser from './compiler/parser'
import { insertSemicolons } from './compiler/semicolons'
import { SourceFileTokens, TokenLocation } from './compiler/tokens'
import { Instruction } from './executor/instructions'
import { StateInfo } from './runtime/debugger'
import { ProcessOutput } from './runtime/process'
import { CompleteExecution } from './runtime/scheduler'
import { compile_tokens, CompileError } from './executor'
import { execute_instructions } from './runtime'

interface InstructionData {
  val: string
}

interface ProgramData {
  output?: string
  instructions: InstructionData[]
  error?: {
    message: string
    type: 'parse' | 'compile' | 'runtime'
    details?: Error | string
  }
  visualData: StateInfo[]
}

interface CompileData {
  output?: string
  instructions: Instruction[]
  symbols: (TokenLocation | null)[]
  error?: {
    message: string
    type: 'parse' | 'compile' | 'runtime'
    details?: Error | string
  }
  visualData: StateInfo[]
}

const runCode = (
  source_code: string,
  heapsize: number,
  completeExecution: CompleteExecution,
  deterministic = true,
  visualisation = true,
  isMultithreaded = true,
  isTriColor = true,
): void => {
  // Parsing.
  let tokens: SourceFileTokens

  const code = insertSemicolons(source_code)
  try {
    tokens = parser.parse(code) as SourceFileTokens
    console.log(tokens)
  } catch (err) {
    const message = (err as Error).message
    const prog_data: ProgramData = {
      instructions: [],
      output: message,
      error: {
        message,
        type: 'parse',
        details: err as string,
      },
      visualData: [],
    }
    completeExecution(prog_data)
    return
  }

  // Compilation.
  let instructions: Instruction[] = []
  let symbols: (TokenLocation | null)[] = []
  try {
    const temp = compile_tokens(tokens)
    instructions = temp.instructions
    symbols = temp.symbols
    console.log(instructions)
  } catch (err) {
    const message = (err as CompileError).message
    const prog_data: ProgramData = {
      instructions: [],
      output: message,
      error: {
        message,
        type: 'compile',
        details: err as CompileError,
      },
      visualData: [],
    }
    completeExecution(prog_data)
    return
  }

  // Execution.
  execute_instructions(
    instructions,
    heapsize,
    symbols,
    deterministic,
    visualisation,
    callback,
    completeExecution,
    isMultithreaded,
    isTriColor,
  )
}

function callback(result: ProcessOutput, completeExecution: CompleteExecution) {
  if (result.errorMessage) {
    console.warn(result.errorMessage)
    const prog_data: ProgramData = {
      instructions: [],
      output: result.errorMessage,
      error: {
        message: result.errorMessage,
        type: 'runtime',
        details: result.errorMessage,
      },
      visualData: [],
    }
    completeExecution(prog_data)
  }

  const prog_data: ProgramData = {
    instructions: [],
    output: result.stdout,
    visualData: result.visual_data,
    error: undefined,
  }
  completeExecution(prog_data)
}

export { type CompileData, type InstructionData, type ProgramData, runCode }
