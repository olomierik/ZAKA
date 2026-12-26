/** Nautilus-style message bus: the same events drive the desk in replay, paper and the UI. */
import type { CoordinationEvent } from './types'

export class MessageBus {
  private log: CoordinationEvent[] = []
  private n = 0
  emit(e: Omit<CoordinationEvent, 'id'>): CoordinationEvent {
    const full = { ...e, id: `e${++this.n}` }
    this.log.push(full)
    if (this.log.length > 400) this.log.splice(0, this.log.length - 400)
    return full
  }
  recent(limit = 80) { return this.log.slice(-limit) }
  clear() { this.log = []; this.n = 0 }
}
