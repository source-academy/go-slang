// Apart from worker.ts, so that importing it does not install the worker's
// message handler.
import { Thread } from './thread'

export let local_thread: Thread

export function setLocalThread(t: Thread) {
  local_thread = t
}

export function clearLocalThread() {
  local_thread = undefined as unknown as Thread
}
