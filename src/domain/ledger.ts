import { MAX_LEDGER_ENTRIES, type DamageEntry, type LedgerEntry } from '../schemas/damage.js'
import type { CreatureInstance, LiveStateV1 } from '../schemas/live-state.js'
import { emit, fail, findCreature, type Env } from './engine-context.js'
import { absorbDamage } from './damage-math.js'
import { addPrompt, isOpen, supersedeOpen } from './prompts.js'

/**
 * Private, attributable HP ledger and deterministic replay.
 *
 * The ledger is the single audit trail; creature HP is always the result of replaying the live
 * (resolved, non-voided) entries for that creature, in `seq` order, from a consistent origin.
 * After every mutation the live entries' `applied` records describe one coherent timeline, so the
 * origin is simply the state before the earliest live entry. This makes voids, corrections and
 * late resolution of an earlier pending hit reorder-safe (temp HP, clamping, overkill).
 *
 * Manual `hp_set` entries are checkpoints inside the timeline. Every applied record carries the
 * max HP before/after it, so the origin includes the max in force before the earliest live entry
 * and heals replayed before a later max change clamp to the max that applied at the time.
 */

type HpEntry = Exclude<LedgerEntry, { kind: 'void' }>

export function ledgerMeta(state: LiveStateV1, env: Env) {
  if (state.ledger.length >= MAX_LEDGER_ENTRIES) {
    fail('ledger_full', 'The damage history for this encounter is full.')
  }
  const seq = state.nextLedgerSeq
  state.nextLedgerSeq += 1
  return {
    id: env.ctx.newId(),
    seq,
    at: env.now,
    round: state.round,
    turnOccurrenceId: state.turn?.occurrenceId ?? null,
    commandId: env.commandId,
  }
}

const isApplied = (e: LedgerEntry): e is HpEntry => e.kind !== 'void' && e.status === 'resolved'

function liveEntries(state: LiveStateV1, creatureId: string): HpEntry[] {
  return state.ledger
    .filter((e): e is HpEntry => isApplied(e) && e.targetId === creatureId)
    .sort((a, b) => a.seq - b.seq)
}

interface Origin {
  current: number
  temp: number
  max: number
}

function captureOrigin(state: LiveStateV1, c: CreatureInstance): Origin {
  const first = liveEntries(state, c.id)[0]
  if (!first?.applied) return { current: c.hp.current, temp: c.hp.temp, max: c.hp.max }
  return {
    current: first.applied.hpBefore,
    temp: first.applied.tempBefore,
    max: first.applied.maxBefore,
  }
}

function replay(state: LiveStateV1, c: CreatureInstance, origin: Origin): void {
  let cur = origin.current
  let temp = origin.temp
  let max = origin.max
  for (const e of liveEntries(state, c.id)) {
    const hpBefore = cur
    const tempBefore = temp
    const maxBefore = max
    let overkill = 0
    switch (e.kind) {
      case 'damage': {
        const r = absorbDamage({ current: cur, temp }, e.effective?.total ?? 0)
        cur = r.current
        temp = r.temp
        overkill = r.overkill
        break
      }
      case 'heal':
        cur = Math.min(max, cur + e.amount)
        break
      case 'hp_set':
        if (e.field === 'current') cur = Math.min(e.value, max)
        else if (e.field === 'temp') temp = e.value
        else {
          max = e.value
          cur = Math.min(cur, max)
        }
        break
    }
    e.applied = {
      hpBefore,
      hpAfter: cur,
      tempBefore,
      tempAfter: temp,
      overkill,
      maxBefore,
      maxAfter: max,
    }
  }
  c.hp = { current: Math.min(cur, max), max, temp }
}

/** 0 HP flags the creature for the DM (never automatic death); healing above 0 clears the flag. */
function reconcileDefeatFlag(state: LiveStateV1, env: Env, c: CreatureInstance): void {
  if (c.hp.current === 0 && c.defeat === 'none') {
    c.defeat = 'flagged'
    emit(env, 'creature.flagged_zero_hp', { creatureId: c.id })
    const open = state.prompts.some(
      (p) => p.kind === 'defeat_confirmation' && p.creatureId === c.id && isOpen(p),
    )
    if (!open)
      addPrompt(state, env, {
        kind: 'defeat_confirmation',
        priority: 'attention',
        creatureId: c.id,
      })
  } else if (c.hp.current > 0 && c.defeat === 'flagged') {
    c.defeat = 'none'
    supersedeOpen(state, env, (p) => p.kind === 'defeat_confirmation' && p.creatureId === c.id)
  }
}

/** Run a ledger mutation for one creature and replay its HP from the pre-mutation origin. */
export function mutateLedger(
  state: LiveStateV1,
  env: Env,
  creatureId: string,
  mutate: () => void,
): CreatureInstance {
  const c = findCreature(state, creatureId)
  const origin = captureOrigin(state, c)
  mutate()
  replay(state, c, origin)
  reconcileDefeatFlag(state, env, c)
  return c
}

export function findDamageEntry(state: LiveStateV1, id: string): DamageEntry {
  const e = state.ledger.find((x) => x.id === id)
  if (!e || e.kind !== 'damage') fail('target_not_found', 'Damage entry not found.')
  return e
}

/** Placeholder until replay fills it in (replay always runs inside mutateLedger). */
export const UNAPPLIED = {
  hpBefore: 0,
  hpAfter: 0,
  tempBefore: 0,
  tempAfter: 0,
  overkill: 0,
  maxBefore: 1,
  maxAfter: 1,
}
