import type { Allegiance } from '../schemas/common.js'
import type { CommandOf } from '../schemas/commands.js'
import { CreatureDefinitionV1 } from '../schemas/creature.js'
import type { CreatureInstance, InitiativeSlot, LiveStateV1 } from '../schemas/live-state.js'
import { emit, fail, findCreature, findSlot, isLive, type Env } from './engine-context.js'
import { MAX_SLOTS, nextTiebreak, resortIfLive } from './initiative.js'
import { initialResources } from './resources.js'

/**
 * Roster overrides: add, duplicate, remove, regroup, hide/reveal and relabel. Definitions are
 * immutable snapshots: adding a creature snapshots the owner's library record (loaded by the
 * trusted server, never supplied by the client) under a new key; library edits never reach a
 * running encounter.
 */

export const MAX_CREATURES = 80

/** Generic player-facing label ("Enemy 3", "Ally 1"). Never reveals the creature's identity. */
function genericLabel(state: LiveStateV1, allegiance: Allegiance, offset: number): string {
  const n = state.creatures.filter((c) => c.allegiance === allegiance).length + offset + 1
  return `${allegiance === 'enemy' ? 'Enemy' : 'Ally'} ${n}`
}

function dmLabelFor(state: LiveStateV1, name: string, offset: number): string {
  const n =
    state.creatures.filter((c) => state.definitions[c.definitionKey]?.name === name).length +
    offset +
    1
  return `${name} ${n}`.slice(0, 80)
}

function newInstance(
  state: LiveStateV1,
  env: Env,
  o: {
    definitionKey: string
    allegiance: Allegiance
    visibility: CreatureInstance['visibility']
    slotId: string
    offset: number
  },
): CreatureInstance {
  const def = state.definitions[o.definitionKey]!
  return {
    id: env.ctx.newId(),
    publicId: env.ctx.newPublicId(),
    dmLabel: dmLabelFor(state, def.name, o.offset),
    publicLabel: genericLabel(state, o.allegiance, o.offset),
    definitionKey: o.definitionKey,
    allegiance: o.allegiance,
    visibility: o.visibility,
    slotId: o.slotId,
    hp: { current: def.hp.average, max: def.hp.average, temp: 0 },
    defeat: 'none',
    resources: initialResources(def),
    abilityUses: [],
    reaction: { spent: false, refreshedAt: null },
    concentration: null,
    ongoing: [],
  }
}

function newCreatureSlot(state: LiveStateV1, env: Env, initiative: number | null): InitiativeSlot {
  if (state.slots.length >= MAX_SLOTS) fail('invalid_command', 'Too many initiative entries.')
  const slot: InitiativeSlot = {
    id: env.ctx.newId(),
    kind: 'creatures',
    creatureIds: [],
    initiative,
    initiativeSource: initiative === null ? null : 'dm',
    tiebreak: nextTiebreak(state),
    revealed: false,
  }
  state.slots.push(slot)
  return slot
}

export function creatureAdd(state: LiveStateV1, env: Env, cmd: CommandOf<'creature.add'>): void {
  const raw = Object.hasOwn(env.ctx.libraryDefinitions, cmd.creatureRecordId)
    ? env.ctx.libraryDefinitions[cmd.creatureRecordId]
    : undefined
  if (raw === undefined || raw === null) fail('target_not_found', 'Library creature not found.')
  const parsed = CreatureDefinitionV1.safeParse(raw)
  if (!parsed.success) fail('invalid_command', 'That library creature needs to be fixed in prep.')
  const initiative = cmd.initiative ?? null
  if (initiative === null && isLive(state)) {
    fail('invalid_command', 'Enter an initiative total for creatures added during combat.')
  }
  if (state.creatures.length + cmd.count > MAX_CREATURES) {
    fail('invalid_command', `An encounter can have at most ${MAX_CREATURES} creatures.`)
  }
  const definitionKey = env.ctx.newId()
  state.definitions[definitionKey] = parsed.data

  const shared = cmd.grouping === 'shared' ? newCreatureSlot(state, env, initiative) : null
  const added: CreatureInstance[] = []
  for (let i = 0; i < cmd.count; i++) {
    const slot = shared ?? newCreatureSlot(state, env, initiative)
    const c = newInstance(state, env, {
      definitionKey,
      allegiance: cmd.allegiance,
      visibility: cmd.visibility,
      slotId: slot.id,
      offset: i,
    })
    added.push(c)
    slot.creatureIds.push(c.id)
  }
  state.creatures.push(...added)
  resortIfLive(state)
  emit(env, 'creature.added', { count: added.length })
  env.data = { creatureIds: added.map((c) => c.id), publicIds: added.map((c) => c.publicId) }
}

/** A fresh copy (full HP, fresh resources) of the same snapshot, sharing the source's turn. */
export function creatureDuplicate(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.duplicate'>,
): void {
  const source = findCreature(state, cmd.creatureId)
  if (state.creatures.length >= MAX_CREATURES) {
    fail('invalid_command', `An encounter can have at most ${MAX_CREATURES} creatures.`)
  }
  const slot = findSlot(state, source.slotId)
  const c = newInstance(state, env, {
    definitionKey: source.definitionKey,
    allegiance: source.allegiance,
    visibility: cmd.visibility ?? source.visibility,
    slotId: slot.id,
    offset: 0,
  })
  state.creatures.push(c)
  slot.creatureIds.push(c.id)
  emit(env, 'creature.duplicated', { creatureId: c.id })
  env.data = { creatureId: c.id, publicId: c.publicId }
}

/** Detach a creature from its slot, dropping the slot if it becomes empty. */
function detach(state: LiveStateV1, c: CreatureInstance): void {
  const slot = findSlot(state, c.slotId)
  slot.creatureIds = slot.creatureIds.filter((id) => id !== c.id)
  if (slot.creatureIds.length === 0) {
    if (state.turn?.slotId === slot.id) {
      fail('invalid_command', 'That creature is the only one taking the current turn.')
    }
    state.slots = state.slots.filter((s) => s.id !== slot.id)
  }
}

/** Remove a mistakenly added creature. Anything with damage history must be defeated/hidden instead. */
export function creatureRemove(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.remove'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  if (state.ledger.some((e) => 'targetId' in e && e.targetId === c.id)) {
    fail(
      'invalid_command',
      'This creature has damage history. Mark it defeated or hide it instead.',
    )
  }
  if (
    state.ledger.some(
      (e) => e.kind === 'damage' && e.source.kind === 'dm_ally' && e.source.creatureId === c.id,
    )
  ) {
    fail(
      'invalid_command',
      'This creature dealt recorded damage. Mark it defeated or hide it instead.',
    )
  }
  detach(state, c)
  state.creatures = state.creatures.filter((x) => x.id !== c.id)
  state.prompts = state.prompts.filter((p) => p.creatureId !== c.id)
  if (state.interlude) {
    const left = state.interlude.eligibleCreatureIds.filter((id) => id !== c.id)
    state.interlude = left.length > 0 ? { ...state.interlude, eligibleCreatureIds: left } : null
  }
  if (state.award?.creatureId === c.id) {
    state.award = { participantId: state.award.participantId, at: state.award.at }
  }
  if (!state.creatures.some((x) => x.definitionKey === c.definitionKey)) {
    delete state.definitions[c.definitionKey]
  }
  emit(env, 'creature.removed')
}

export function slotRegroup(state: LiveStateV1, env: Env, cmd: CommandOf<'slot.regroup'>): void {
  const c = findCreature(state, cmd.creatureId)
  const target = cmd.target
  if (target.kind === 'join_slot') {
    const dest = findSlot(state, target.slotId)
    if (dest.kind !== 'creatures')
      fail('invalid_command', 'Creatures can only join a creature group.')
    if (dest.id === c.slotId) return
    detach(state, c)
    dest.creatureIds.push(c.id)
    c.slotId = dest.id
  } else {
    if (target.initiative === null && isLive(state)) {
      fail('invalid_command', 'Enter an initiative total for the new entry.')
    }
    const current = findSlot(state, c.slotId)
    if (current.creatureIds.length === 1) {
      current.initiative = target.initiative
      current.initiativeSource = target.initiative === null ? null : 'dm'
    } else {
      detach(state, c)
      const slot = newCreatureSlot(state, env, target.initiative)
      // A creature split off a revealed group has already been seen in the order.
      slot.revealed = current.revealed
      slot.creatureIds.push(c.id)
      c.slotId = slot.id
    }
  }
  resortIfLive(state)
  emit(env, 'slot.regrouped', { creatureId: c.id })
}

export function creatureSetVisibility(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.set_visibility'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  c.visibility = cmd.visibility
  emit(env, 'creature.visibility', { creatureId: c.id, visibility: cmd.visibility })
}

export function creatureSetPublicLabel(
  state: LiveStateV1,
  env: Env,
  cmd: CommandOf<'creature.set_public_label'>,
): void {
  const c = findCreature(state, cmd.creatureId)
  c.publicLabel = cmd.label
  emit(env, 'creature.relabeled', { creatureId: c.id })
}
