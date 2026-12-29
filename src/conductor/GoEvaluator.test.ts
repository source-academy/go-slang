import { Conduit } from '@sourceacademy/conductor/conduit'
import { BasicHostPlugin } from '@sourceacademy/conductor/host'
import { RunnerStatus } from '@sourceacademy/conductor/types'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { describe, expect, test } from 'vitest'

const BUNDLE = path.resolve(__dirname, '../../dist/conductor/GoEvaluator.js')

// Runs the bundle with what the Playground's worker has: self, strict mode (it
// is a module worker), and neither SharedArrayBuffer nor Node's globals.
const WORKER = `
const { parentPort, workerData } = require("worker_threads");
const code = require("fs").readFileSync(workerData, "utf8");
globalThis.SharedArrayBuffer = undefined;
console.log = console.warn = () => {};
parentPort.location = { href: "https://example.org/evaluator.js" };
new Function("require", "process", "module", "self", "importScripts", '"use strict";' + code)(
  undefined, undefined, undefined, parentPort, () => {},
);
`

async function evaluate(source: string) {
  const worker = new Worker(WORKER, { eval: true, workerData: BUNDLE })
  const wrappers = new Map()
  const link = {
    postMessage: (message: unknown, transfer: never[]) =>
      worker.postMessage(message, transfer),
    addEventListener(type: string, listener: (event: unknown) => void) {
      const wrapped =
        type === 'message'
          ? (data: unknown) => listener({ data })
          : (event: unknown) => listener(event)
      wrappers.set(listener, wrapped)
      worker.on(type, wrapped)
    },
    removeEventListener: (type: string, listener: unknown) =>
      worker.off(type, wrappers.get(listener)),
    terminate: () => worker.terminate(),
  }

  const log: unknown[][] = []
  let settle: (value?: unknown) => void
  const settled = new Promise((resolve) => (settle = resolve))
  class Host extends BasicHostPlugin {
    async requestFile() {
      return source
    }
    async requestLoadPlugin() {
      // The evaluator asks for none.
    }
    queryPluginResolutions() {
      return {}
    }
    override receiveOutput(text: string) {
      log.push(['output', text])
    }
    override receiveResult() {
      settle()
    }
    override receiveError(error: { message: string; line?: number }) {
      log.push(['error', error.message, error.line])
      settle()
    }
    override receiveStatusUpdate(status: number, active: boolean) {
      if (status === RunnerStatus.STOPPED && active) settle()
    }
  }

  const conduit = new Conduit(link as never, true)
  const host = conduit.registerPlugin(Host as never) as Host
  try {
    await conduit.ready
    host.startEvaluator('main.go')
    await settled
    return log
  } finally {
    await worker.terminate()
  }
}

const program = (body: string) =>
  `package main\nimport "fmt"\nfunc main() {\n${body}\n}\n`

describe('the Conductor evaluator bundle', () => {
  test('sends each line as it is printed, and a last unfinished one', async () => {
    const log = await evaluate(
      program('fmt.Println("a", 1)\nfmt.Print(`b\nc`)'),
    )
    expect(log).toEqual([
      ['output', 'a 1'],
      ['output', 'b'],
      ['output', 'c'],
    ])
  })

  test('runs goroutines and channels', async () => {
    const log = await evaluate(
      program(
        'c := make(chan int)\ngo func() { c <- 6 * 7 }()\nfmt.Println(<-c)',
      ),
    )
    expect(log).toEqual([['output', '42']])
  })

  test('reports a syntax error with its line', async () => {
    const [first] = await evaluate(program('x := ('))
    expect(first[0]).toBe('error')
    expect(first[2]).toBeGreaterThan(3)
  })

  test('reports a program that does not compile', async () => {
    const [first] = await evaluate(program('fmt.Println(x)'))
    expect(first[0]).toBe('error')
    expect(first[1]).toContain('x')
    expect(first[2]).toBe(4)
  })

  test('keeps the output before a runtime error', async () => {
    const log = await evaluate(
      program('fmt.Println(1)\nc := make(chan int)\n<-c'),
    )
    expect(log[0]).toEqual(['output', '1'])
    expect(log[1][1]).toContain('deadlock')
  })
})
