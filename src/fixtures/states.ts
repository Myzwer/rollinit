import type { CreatureDefinitionV1 } from '../schemas/creature'
import type { DamageEntry, EffectiveComponent, HpSetEntry } from '../schemas/damage'
import { DEFAULT_FEATURE_TOGGLES } from '../schemas/features'
import type {
  CreatureInstance,
  InitiativeSlot,
  LiveStateV1,
  ResourceState,
} from '../schemas/live-state'
import type { Prompt } from '../schemas/prompts'
import {
  placeholderColossus,
  placeholderHound,
  placeholderMage,
  placeholderRaider,
  placeholderShade,
} from './creatures'
import { NS, PUBLIC_IDS, at, fid } from './ids'

/**
 * Synthetic live states. These are hand-authored contract fixtures, NOT engine output:
 * the numbers show what a correct state looks like; the Phase 1 engine must reproduce
 * equivalent states from commands. They also feed the projection/leak tests.
 */

const clone = <T>(v: T): T => structuredClone(v)

// ---- ids ---------------------------------------------------------------------------------------

export const P = {
  pc1: fid(NS.participant, 1),
  pc2: fid(NS.participant, 2),
  pc3: fid(NS.participant, 3),
} as const

export const S = {
  pc1: fid(NS.slot, 1),
  mage: fid(NS.slot, 2),
  hound: fid(NS.slot, 3),
  raiders: fid(NS.slot, 4),
  shade: fid(NS.slot, 5),
  pc2: fid(NS.slot, 6),
  reinforcement: fid(NS.slot, 7),
  pc3: fid(NS.slot, 8),
  // solo encounter
  soloPc1: fid(NS.slot, 21),
  colossus: fid(NS.slot, 22),
  soloPc2: fid(NS.slot, 23),
  soloPc3: fid(NS.slot, 24),
} as const

export const C = {
  raider1: fid(NS.creature, 1),
  raider2: fid(NS.creature, 2),
  raider3: fid(NS.creature, 3),
  hound: fid(NS.creature, 4),
  mage: fid(NS.creature, 5),
  shade: fid(NS.creature, 6),
  reinforcement: fid(NS.creature, 7),
  colossus: fid(NS.creature, 8),
} as const

export const D = {
  raider: fid(NS.definition, 1),
  hound: fid(NS.definition, 2),
  mage: fid(NS.definition, 3),
  shade: fid(NS.definition, 4),
  colossus: fid(NS.definition, 5),
} as const

export const ENCOUNTER_SKIRMISH_ID = fid(NS.encounter, 1)
export const ENCOUNTER_SOLO_ID = fid(NS.encounter, 2)

/** Turn occurrence ids: unique per turn start, never reused. */
export const occ = (n: number) => fid(NS.occurrence, n)

// ---- builders ----------------------------------------------------------------------------------

function initialResources(def: CreatureDefinitionV1): Record<string, ResourceState> {
  const out: Record<string, ResourceState> = {}
  for (const r of def.resources) {
    switch (r.kind) {
      case 'legendary_actions':
      case 'legendary_resistance':
      case 'limited_use':
        out[r.id] = { kind: 'counter', current: r.max, max: r.max }
        break
      case 'generic_counter':
        out[r.id] = { kind: 'counter', current: r.initial, max: r.max }
        break
      case 'recharge':
        out[r.id] = { kind: 'recharge', ready: r.startsReady }
        break
      case 'at_will':
        out[r.id] = { kind: 'unlimited' }
        break
      case 'villain_actions':
        out[r.id] = { kind: 'villain_actions', usedAbilityIds: [], lastUsedRound: null }
        break
    }
  }
  return out
}

function creature(opts: {
  id: string
  publicId: string
  dmLabel: string
  publicLabel: string
  def: CreatureDefinitionV1
  defKey: string
  allegiance: 'enemy' | 'ally'
  visibility: 'visible' | 'hidden'
  slotId: string
  note?: string
}): CreatureInstance {
  return {
    id: opts.id,
    publicId: opts.publicId,
    dmLabel: opts.dmLabel,
    publicLabel: opts.publicLabel,
    definitionKey: opts.defKey,
    allegiance: opts.allegiance,
    visibility: opts.visibility,
    slotId: opts.slotId,
    hp: { current: opts.def.hp.average, max: opts.def.hp.average, temp: 0 },
    defeat: 'none',
    resources: initialResources(opts.def),
    abilityUses: [],
    reaction: { spent: false, refreshedAt: null },
    concentration: null,
    ongoing: [],
    ...(opts.note ? { note: opts.note } : {}),
  }
}

const participants: LiveStateV1['participants'] = [
  { id: P.pc1, kind: 'pc', displayName: 'Character One', partyCharacterId: fid(NS.party, 1) },
  { id: P.pc2, kind: 'pc', displayName: 'Character Two', partyCharacterId: fid(NS.party, 2) },
  { id: P.pc3, kind: 'temp_pc', displayName: 'Character Three' },
]

const slot = (
  id: string,
  kind: 'participant' | 'creatures',
  initiative: number | null,
  source: InitiativeSlot['initiativeSource'],
  tiebreak: number,
  extra: { participantId?: string; creatureIds?: string[] },
): InitiativeSlot => ({
  id,
  kind,
  ...(extra.participantId ? { participantId: extra.participantId } : {}),
  creatureIds: extra.creatureIds ?? [],
  initiative,
  initiativeSource: source,
  tiebreak,
  revealed: false,
})

// ---- Skirmish encounter: lobby -----------------------------------------------------------------

/**
 * Skirmish lobby: Character One and Three submitted, Character Two has not. Includes a DM ally,
 * three raiders sharing ONE initiative slot (distinct ids/HP), a caster, a HIDDEN shade and a
 * HIDDEN reinforcement.
 */
export const skirmishLobby: LiveStateV1 = {
  schemaVersion: 1,
  encounterId: ENCOUNTER_SKIRMISH_ID,
  name: 'Fixture Skirmish',
  status: 'lobby',
  features: { ...DEFAULT_FEATURE_TOGGLES },
  round: 0,
  turn: null,
  interlude: null,
  collaborationUnlockedAt: null,
  nextTurnSeq: 1,
  participants: clone(participants),
  slots: [
    slot(S.pc1, 'participant', 18, 'player', 0, { participantId: P.pc1 }),
    slot(S.mage, 'creatures', 16, 'prepared', 1, { creatureIds: [C.mage] }),
    slot(S.hound, 'creatures', 14, 'prepared', 2, { creatureIds: [C.hound] }),
    slot(S.raiders, 'creatures', 12, 'prepared', 3, {
      creatureIds: [C.raider1, C.raider2, C.raider3],
    }),
    slot(S.shade, 'creatures', 11, 'prepared', 4, { creatureIds: [C.shade] }),
    slot(S.pc2, 'participant', null, null, 5, { participantId: P.pc2 }),
    slot(S.reinforcement, 'creatures', 8, 'prepared', 6, { creatureIds: [C.reinforcement] }),
    slot(S.pc3, 'participant', 6, 'player', 7, { participantId: P.pc3 }),
  ],
  creatures: [
    creature({
      id: C.raider1,
      publicId: PUBLIC_IDS.raider1,
      dmLabel: 'Placeholder Raider A',
      publicLabel: 'Raider 1',
      def: placeholderRaider,
      defKey: D.raider,
      allegiance: 'enemy',
      visibility: 'visible',
      slotId: S.raiders,
    }),
    creature({
      id: C.raider2,
      publicId: PUBLIC_IDS.raider2,
      dmLabel: 'Placeholder Raider B',
      publicLabel: 'Raider 2',
      def: placeholderRaider,
      defKey: D.raider,
      allegiance: 'enemy',
      visibility: 'visible',
      slotId: S.raiders,
    }),
    creature({
      id: C.raider3,
      publicId: PUBLIC_IDS.raider3,
      dmLabel: 'Placeholder Raider C',
      publicLabel: 'Raider 3',
      def: placeholderRaider,
      defKey: D.raider,
      allegiance: 'enemy',
      visibility: 'visible',
      slotId: S.raiders,
    }),
    creature({
      id: C.hound,
      publicId: PUBLIC_IDS.hound,
      dmLabel: 'Placeholder Hound',
      publicLabel: 'Hound',
      def: placeholderHound,
      defKey: D.hound,
      allegiance: 'ally',
      visibility: 'visible',
      slotId: S.hound,
    }),
    creature({
      id: C.mage,
      publicId: PUBLIC_IDS.mage,
      dmLabel: 'Placeholder Mage',
      publicLabel: 'Caster 1',
      def: placeholderMage,
      defKey: D.mage,
      allegiance: 'enemy',
      visibility: 'visible',
      slotId: S.mage,
    }),
    creature({
      id: C.shade,
      publicId: PUBLIC_IDS.shade,
      dmLabel: 'Placeholder Shade',
      publicLabel: 'Shape 1',
      def: placeholderShade,
      defKey: D.shade,
      allegiance: 'enemy',
      visibility: 'hidden',
      slotId: S.shade,
      note: 'Lorem ipsum note.',
    }),
    creature({
      id: C.reinforcement,
      publicId: PUBLIC_IDS.reinforcement,
      dmLabel: 'Placeholder Raider D (reinforcement)',
      publicLabel: 'Raider 4',
      def: placeholderRaider,
      defKey: D.raider,
      allegiance: 'enemy',
      visibility: 'hidden',
      slotId: S.reinforcement,
    }),
  ],
  definitions: {
    [D.raider]: clone(placeholderRaider),
    [D.hound]: clone(placeholderHound),
    [D.mage]: clone(placeholderMage),
    [D.shade]: clone(placeholderShade),
  },
  prompts: [],
  ledger: [],
  nextLedgerSeq: 1,
  award: null,
  createdAt: at(-600),
  startedAt: null,
  completedAt: null,
}

// ---- ledger helpers (fixture-only; NOT the engine) -----------------------------------------------

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

function hit(
  state: Mutable<LiveStateV1>,
  o: {
    cmd: number
    byParticipant: string
    target: string
    components: { type: DamageEntry['original'][number]['type']; amount: number }[]
    effective?: EffectiveComponent[]
    round: number
    occurrence: number
    seconds: number
  },
): DamageEntry {
  const target = state.creatures.find((c) => c.id === o.target)!
  const effective =
    o.effective ??
    o.components.map((c) => ({
      type: c.type,
      original: c.amount,
      effective: c.amount,
      modifier: 'none' as const,
    }))
  const total = effective.reduce((a, b) => a + b.effective, 0)
  const absorbedByTemp = Math.min(target.hp.temp, total)
  const hpLoss = Math.min(target.hp.current, total - absorbedByTemp)
  const entry: DamageEntry = {
    id: fid(NS.ledger, state.nextLedgerSeq),
    seq: state.nextLedgerSeq,
    at: at(o.seconds),
    round: o.round,
    turnOccurrenceId: occ(o.occurrence),
    commandId: fid(NS.command, o.cmd),
    kind: 'damage',
    targetId: o.target,
    source: { kind: 'player', participantId: o.byParticipant },
    original: o.components,
    status: 'resolved',
    effective: { components: effective, total },
    applied: {
      hpBefore: target.hp.current,
      hpAfter: target.hp.current - hpLoss,
      tempBefore: target.hp.temp,
      tempAfter: target.hp.temp - absorbedByTemp,
      overkill: Math.max(0, total - absorbedByTemp - target.hp.current),
      maxBefore: target.hp.max,
      maxAfter: target.hp.max,
    },
    resolution: { kind: 'auto', by: 'system', at: at(o.seconds) },
  }
  target.hp.current -= hpLoss
  target.hp.temp -= absorbedByTemp
  if (target.hp.current === 0 && target.defeat === 'none') target.defeat = 'flagged'
  state.ledger = [...state.ledger, entry]
  state.nextLedgerSeq += 1
  return entry
}

function reveal(state: Mutable<LiveStateV1>, ...slotIds: string[]) {
  state.slots = state.slots.map((s) => (slotIds.includes(s.id) ? { ...s, revealed: true } : s))
}

// ---- Skirmish: round one (mid-round, current = raider group) --------------------------------------

function buildRound1(): LiveStateV1 {
  const s = clone(skirmishLobby) as Mutable<LiveStateV1>
  s.status = 'active'
  s.round = 1
  s.startedAt = at(0)
  // Character Two finished the lobby with a submission.
  s.slots = s.slots.map((x) =>
    x.id === S.pc2 ? { ...x, initiative: 10, initiativeSource: 'player' as const } : x,
  )
  // Progressive reveal: only slots that have acted (or are acting) are public.
  reveal(s, S.pc1, S.mage, S.hound, S.raiders)
  s.turn = {
    occurrenceId: occ(4),
    seq: 4,
    slotId: S.raiders,
    round: 1,
    startedAt: at(95),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  s.nextTurnSeq = 5

  // Mage acted on its turn (occurrence 2): started concentration on Warding Veil (1 slot).
  const mage = s.creatures.find((c) => c.id === C.mage)!
  mage.concentration = {
    abilityId: 'warding_veil',
    label: 'Warding Veil',
    startedRound: 1,
    startedOccurrenceId: occ(2),
  }
  mage.resources = { spell_slots: { kind: 'counter', current: 2, max: 3 } }
  mage.abilityUses = [{ abilityId: 'warding_veil', round: 1, turnOccurrenceId: occ(2), at: at(50) }]

  // Character One's turn (occurrence 1): two separate hits on the same raider = two instances.
  hit(s, {
    cmd: 1,
    byParticipant: P.pc1,
    target: C.raider1,
    components: [{ type: 'slashing', amount: 9 }],
    round: 1,
    occurrence: 1,
    seconds: 30,
  })
  hit(s, {
    cmd: 2,
    byParticipant: P.pc1,
    target: C.raider1,
    components: [{ type: 'slashing', amount: 6 }],
    round: 1,
    occurrence: 1,
    seconds: 36,
  })
  return s
}
export const skirmishRound1: LiveStateV1 = buildRound1()

// ---- Skirmish: round two (full visible order, concentration resolved) -----------------------------

function buildRound2(): LiveStateV1 {
  const s = clone(skirmishRound1) as Mutable<LiveStateV1>
  reveal(s, ...s.slots.map((x) => x.id))
  // Later round-one turns happened: shade (hidden, occurrence 5), PC2 (6), reinforcement (7), PC3 (8).
  // Character Two's single 27-damage hit (15 piercing + 12 radiant) on the concentrating mage.
  const mageHit = hit(s, {
    cmd: 3,
    byParticipant: P.pc2,
    target: C.mage,
    components: [
      { type: 'piercing', amount: 15 },
      { type: 'radiant', amount: 12 },
    ],
    round: 1,
    occurrence: 6,
    seconds: 130,
  })
  const concentration: Prompt = {
    id: fid(NS.prompt, 1),
    kind: 'concentration_check',
    status: 'resolved',
    priority: 'modal',
    creatureId: C.mage,
    createdAt: at(130),
    round: 1,
    damageEntryId: mageHit.id,
    abilityId: 'warding_veil',
    dc: 13, // floor(27 / 2) = 13
    conSaveBonus: 5,
    neededRoll: 8,
    resolution: { outcome: 'maintained', at: at(140) },
  }
  s.prompts = [concentration]
  s.round = 2
  s.collaborationUnlockedAt = at(260) // round 2 starts: collaboration unlocks (sticky)
  s.turn = {
    occurrenceId: occ(9),
    seq: 9,
    slotId: S.pc1,
    round: 2,
    startedAt: at(260),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  s.nextTurnSeq = 10
  return s
}
export const skirmishRound2: LiveStateV1 = buildRound2()

// ---- Skirmish: pending damage + revealed shade ---------------------------------------------------

function buildPending(): LiveStateV1 {
  const s = clone(skirmishRound2) as Mutable<LiveStateV1>
  // DM revealed the shade; the reinforcement stays hidden.
  s.creatures = s.creatures.map((c) =>
    c.id === C.shade ? { ...c, visibility: 'visible' as const } : c,
  )
  s.round = 2
  s.turn = {
    occurrenceId: occ(16),
    seq: 16,
    slotId: S.pc3,
    round: 2,
    startedAt: at(420),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  s.nextTurnSeq = 17
  const entryId = fid(NS.ledger, s.nextLedgerSeq)
  const promptId = fid(NS.prompt, 2)
  const pending: DamageEntry = {
    id: entryId,
    seq: s.nextLedgerSeq,
    at: at(430),
    round: 2,
    turnOccurrenceId: occ(16),
    commandId: fid(NS.command, 4),
    kind: 'damage',
    targetId: C.shade,
    source: { kind: 'player', participantId: P.pc3 },
    original: [{ type: 'radiant', amount: 10 }],
    status: 'pending',
    pendingReason: 'conditional_defense',
    pendingPromptId: promptId,
  }
  s.ledger = [...s.ledger, pending]
  s.nextLedgerSeq += 1
  s.prompts = [
    ...s.prompts,
    {
      id: promptId,
      kind: 'damage_adjudication',
      status: 'open',
      priority: 'attention',
      creatureId: C.shade,
      createdAt: at(430),
      round: 2,
      damageEntryId: entryId,
      options: [
        { id: 'normal', label: 'Apply damage normally', effect: 'normal' },
        {
          id: 'shadow_ward',
          label: 'Shadow Ward applies (resistance to radiant)',
          effect: 'resistance',
        },
      ],
    },
  ]
  return s
}
export const skirmishPendingDamage: LiveStateV1 = buildPending()

// ---- Skirmish: paused mid-turn ----------------------------------------------------------------------

function buildPaused(): LiveStateV1 {
  const s = clone(skirmishRound1) as Mutable<LiveStateV1>
  s.status = 'paused'
  s.turn = { ...s.turn!, pausedAt: at(200) }
  return s
}
export const skirmishPaused: LiveStateV1 = buildPaused()

// ---- Skirmish: completed with optional award ---------------------------------------------------------

function buildCompleted(): LiveStateV1 {
  const s = clone(skirmishRound2) as Mutable<LiveStateV1>
  s.round = 3
  s.status = 'completed'
  s.interlude = null
  // Reveal the shade for the recap fixture while the reinforcement stays hidden (never appears).
  s.creatures = s.creatures.map((c) =>
    c.id === C.shade ? { ...c, visibility: 'visible' as const } : c,
  )
  // Character One finishes raider 1 (7 slashing). Character Three's 27 in one hit on raider 2.
  hit(s, {
    cmd: 5,
    byParticipant: P.pc1,
    target: C.raider1,
    components: [{ type: 'slashing', amount: 7 }],
    round: 2,
    occurrence: 9,
    seconds: 280,
  })
  hit(s, {
    cmd: 6,
    byParticipant: P.pc3,
    target: C.raider2,
    components: [
      { type: 'piercing', amount: 15 },
      { type: 'radiant', amount: 12 },
    ],
    round: 2,
    occurrence: 16,
    seconds: 430,
  })
  // DM manually sets Raider 3 to 0 HP via a checkpoint (manual HP set).
  const r3 = s.creatures.find((c) => c.id === C.raider3)!
  const setEntry: HpSetEntry = {
    id: fid(NS.ledger, s.nextLedgerSeq),
    seq: s.nextLedgerSeq,
    at: at(450),
    round: 2,
    turnOccurrenceId: occ(16),
    commandId: fid(NS.command, 7),
    kind: 'hp_set',
    targetId: C.raider3,
    field: 'current',
    value: 0,
    applied: {
      hpBefore: r3.hp.current,
      hpAfter: 0,
      tempBefore: 0,
      tempAfter: 0,
      overkill: 0,
      maxBefore: r3.hp.max,
      maxAfter: r3.hp.max,
    },
    status: 'resolved',
  }
  r3.hp.current = 0
  s.ledger = [...s.ledger, setEntry]
  s.nextLedgerSeq += 1
  for (const id of [C.raider1, C.raider2, C.raider3]) {
    const c = s.creatures.find((x) => x.id === id)!
    c.defeat = 'confirmed'
  }
  s.turn = { ...s.turn!, endedAt: at(500) }
  s.award = { participantId: P.pc2, creatureId: C.raider1, at: at(505) }
  s.completedAt = at(520)
  return s
}
export const skirmishCompleted: LiveStateV1 = buildCompleted()

// ---- Solo encounter: legendary + villain interludes ------------------------------------------------

function buildSolo(): LiveStateV1 {
  const colossus = creature({
    id: C.colossus,
    publicId: PUBLIC_IDS.colossus,
    dmLabel: 'Placeholder Colossus',
    publicLabel: 'Giant Shape',
    def: placeholderColossus,
    defKey: D.colossus,
    allegiance: 'enemy',
    visibility: 'visible',
    slotId: S.colossus,
  })
  const state: LiveStateV1 = {
    schemaVersion: 1,
    encounterId: ENCOUNTER_SOLO_ID,
    name: 'Fixture Solo',
    status: 'active',
    features: { ...DEFAULT_FEATURE_TOGGLES },
    round: 2,
    turn: {
      occurrenceId: occ(105),
      seq: 5,
      slotId: S.soloPc1,
      round: 2,
      startedAt: at(300),
      pausedAt: null,
      accumulatedPauseMs: 0,
      endedAt: at(340), // Character One ended; between-turn window is open
    },
    interlude: {
      afterOccurrenceId: occ(105),
      kind: 'legendary',
      eligibleCreatureIds: [C.colossus],
    },
    collaborationUnlockedAt: at(250),
    nextTurnSeq: 6,
    participants: clone(participants),
    slots: [
      {
        ...slot(S.soloPc1, 'participant', 17, 'player', 0, { participantId: P.pc1 }),
        revealed: true,
      },
      {
        ...slot(S.colossus, 'creatures', 13, 'prepared', 1, { creatureIds: [C.colossus] }),
        revealed: true,
      },
      {
        ...slot(S.soloPc2, 'participant', 9, 'player', 2, { participantId: P.pc2 }),
        revealed: true,
      },
      {
        ...slot(S.soloPc3, 'participant', 5, 'player', 3, { participantId: P.pc3 }),
        revealed: true,
      },
    ],
    creatures: [colossus],
    definitions: { [D.colossus]: clone(placeholderColossus) },
    prompts: [],
    ledger: [],
    nextLedgerSeq: 1,
    award: null,
    createdAt: at(-300),
    startedAt: at(0),
    completedAt: null,
  }
  const c = state.creatures[0]!
  // Used Breath Wave in round 1 (recharge spent) and the opener villain action.
  c.resources.breath_recharge = { kind: 'recharge', ready: false }
  c.resources.villain_set = {
    kind: 'villain_actions',
    usedAbilityIds: ['villain_opener'],
    lastUsedRound: 1,
  }
  c.abilityUses = [
    { abilityId: 'breath_wave', round: 1, turnOccurrenceId: occ(102), at: at(120) },
    { abilityId: 'villain_opener', round: 1, turnOccurrenceId: null, at: at(60) },
  ]
  hit(state as Mutable<LiveStateV1>, {
    cmd: 101,
    byParticipant: P.pc1,
    target: C.colossus,
    components: [{ type: 'slashing', amount: 20 }],
    effective: [{ type: 'slashing', original: 20, effective: 10, modifier: 'resistance' }],
    round: 2,
    occurrence: 105,
    seconds: 320,
  })
  return state
}
export const soloLegendaryInterlude: LiveStateV1 = buildSolo()

function buildSoloVillain(): LiveStateV1 {
  const s = clone(soloLegendaryInterlude) as Mutable<LiveStateV1>
  // Character Two's turn ended; a villain action opportunity is open (one per round, each once).
  s.turn = {
    occurrenceId: occ(106),
    seq: 6,
    slotId: S.soloPc2,
    round: 2,
    startedAt: at(360),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: at(400),
  }
  s.nextTurnSeq = 7
  s.interlude = { afterOccurrenceId: occ(106), kind: 'villain', eligibleCreatureIds: [C.colossus] }
  return s
}
export const soloVillainInterlude: LiveStateV1 = buildSoloVillain()

// ---- Prompt states: open concentration check, flagged defeat, creature turn with recharge ------

function buildConcentrationCheck(): LiveStateV1 {
  const s = clone(skirmishRound2) as Mutable<LiveStateV1>
  const entry = hit(s, {
    cmd: 901,
    byParticipant: P.pc1,
    target: C.mage,
    components: [{ type: 'fire', amount: 8 }],
    effective: [{ type: 'fire', original: 8, effective: 4, modifier: 'resistance' }],
    round: 2,
    occurrence: 9,
    seconds: 290,
  })
  s.prompts = [
    ...s.prompts,
    {
      id: fid(NS.prompt, 901),
      kind: 'concentration_check',
      status: 'open',
      priority: 'modal',
      creatureId: C.mage,
      createdAt: at(290),
      round: 2,
      damageEntryId: entry.id,
      abilityId: 'warding_veil',
      dc: 10,
      conSaveBonus: 5,
      neededRoll: 5,
    },
  ]
  return s
}

function buildDefeatFlagged(): LiveStateV1 {
  const s = clone(skirmishRound2) as Mutable<LiveStateV1>
  hit(s, {
    cmd: 902,
    byParticipant: P.pc1,
    target: C.raider1,
    components: [{ type: 'slashing', amount: 9 }],
    round: 2,
    occurrence: 9,
    seconds: 300,
  })
  s.prompts = [
    ...s.prompts,
    {
      id: fid(NS.prompt, 902),
      kind: 'defeat_confirmation',
      status: 'open',
      priority: 'attention',
      creatureId: C.raider1,
      createdAt: at(300),
      round: 2,
    },
  ]
  return s
}

function buildSoloCreatureTurn(): LiveStateV1 {
  const s = clone(soloLegendaryInterlude) as Mutable<LiveStateV1>
  s.interlude = null
  s.turn = {
    occurrenceId: occ(107),
    seq: 6,
    slotId: S.colossus,
    round: 2,
    startedAt: at(360),
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
  }
  s.nextTurnSeq = 7
  const colossus = s.creatures[0]!
  colossus.abilityUses = [
    ...colossus.abilityUses,
    { abilityId: 'slam', round: 2, turnOccurrenceId: occ(107), at: at(380) },
  ]
  s.prompts = [
    {
      id: fid(NS.prompt, 903),
      kind: 'recharge_check',
      status: 'open',
      priority: 'attention',
      creatureId: C.colossus,
      createdAt: at(360),
      round: 2,
      resourceId: 'breath_recharge',
      threshold: 5,
    },
  ]
  return s
}

/** Mage hit by resisted fire while concentrating: one open concentration check. */
export const skirmishConcentrationCheck: LiveStateV1 = buildConcentrationCheck()
/** Raider dropped to 0 HP: defeat flagged, awaiting DM confirmation (never automatic). */
export const skirmishDefeatFlagged: LiveStateV1 = buildDefeatFlagged()
/** The colossus's own turn: slam used, bonus action unused, recharge roll open. */
export const soloCreatureTurn: LiveStateV1 = buildSoloCreatureTurn()

export const FIXTURE_STATES = {
  skirmishLobby,
  skirmishRound1,
  skirmishRound2,
  skirmishPendingDamage,
  skirmishPaused,
  skirmishCompleted,
  soloLegendaryInterlude,
  soloVillainInterlude,
  skirmishConcentrationCheck,
  skirmishDefeatFlagged,
  soloCreatureTurn,
} as const
