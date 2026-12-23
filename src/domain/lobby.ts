import { DEFAULT_FEATURE_TOGGLES, type FeatureToggles } from '../schemas/features.js'
import type { PreparedEncounterV1 } from '../schemas/library.js'
import { LiveStateV1, type CreatureInstance, type InitiativeSlot } from '../schemas/live-state.js'
import { initialResources } from './resources.js'

/**
 * Build the initial lobby state for one encounter run from a prepared encounter. Pure: ids and
 * the clock come from the trusted caller. Every run gets fresh participant/slot/creature ids and
 * random public ids; definitions are copied from the prepared snapshots (never re-read from the
 * library). Default tiebreak: participants first, then creatures in prepared order.
 */

export interface LobbyInputs {
  encounterId: string
  now: string
  newId: () => string
  newPublicId: () => string
  features?: FeatureToggles
}

export interface LobbyResult {
  state: LiveStateV1
  /** Prepared participant id -> live participant id (for creating seat rows). */
  participantIds: Record<string, string>
}

export function createLobbyState(prepared: PreparedEncounterV1, inputs: LobbyInputs): LobbyResult {
  const { newId, newPublicId } = inputs
  const participantIds: Record<string, string> = {}
  const participants: LiveStateV1['participants'] = []
  const slots: InitiativeSlot[] = []
  const creatures: CreatureInstance[] = []
  const definitions: LiveStateV1['definitions'] = {}
  let tiebreak = 0

  for (const p of prepared.participants) {
    const id = newId()
    participantIds[p.id] = id
    participants.push(
      p.kind === 'roster'
        ? { id, kind: 'pc', displayName: p.displayName, partyCharacterId: p.partyCharacterId }
        : { id, kind: 'temp_pc', displayName: p.displayName },
    )
    slots.push({
      id: newId(),
      kind: 'participant',
      participantId: id,
      creatureIds: [],
      initiative: null,
      initiativeSource: null,
      tiebreak: tiebreak++,
      revealed: false,
    })
  }

  const creatureSlot = (initiative: number | null): InitiativeSlot => {
    const slot: InitiativeSlot = {
      id: newId(),
      kind: 'creatures',
      creatureIds: [],
      initiative,
      initiativeSource: initiative === null ? null : 'prepared',
      tiebreak: Math.min(1000, tiebreak++),
      revealed: false,
    }
    slots.push(slot)
    return slot
  }

  for (const entry of prepared.creatures) {
    const definitionKey = newId()
    definitions[definitionKey] = structuredClone(entry.snapshot)
    const shared = entry.grouping === 'shared' ? creatureSlot(entry.sharedInitiative) : null
    for (const inst of entry.instances) {
      const slot = shared ?? creatureSlot(inst.initiative)
      const hp = inst.startingHp ?? entry.snapshot.hp.average
      const c: CreatureInstance = {
        id: newId(),
        publicId: newPublicId(),
        dmLabel: inst.dmLabel,
        publicLabel: inst.publicLabel,
        definitionKey,
        allegiance: entry.allegiance,
        visibility: entry.visibility,
        slotId: slot.id,
        hp: { current: hp, max: hp, temp: 0 },
        defeat: 'none',
        resources: initialResources(entry.snapshot),
        abilityUses: [],
        reaction: { spent: false, refreshedAt: null },
        concentration: null,
        ongoing: [],
        ...(inst.note ? { note: inst.note } : {}),
      }
      slot.creatureIds.push(c.id)
      creatures.push(c)
    }
  }

  const state: LiveStateV1 = {
    schemaVersion: 1,
    encounterId: inputs.encounterId,
    name: prepared.name,
    status: 'lobby',
    features: { ...(inputs.features ?? DEFAULT_FEATURE_TOGGLES) },
    round: 0,
    turn: null,
    interlude: null,
    collaborationUnlockedAt: null,
    nextTurnSeq: 1,
    participants,
    slots,
    creatures,
    definitions,
    prompts: [],
    ledger: [],
    nextLedgerSeq: 1,
    award: null,
    createdAt: inputs.now,
    startedAt: null,
    completedAt: null,
  }
  return { state: LiveStateV1.parse(state), participantIds }
}
