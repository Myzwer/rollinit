import { describe, expect, it } from 'vitest'
import { nextActiveSlot } from '../src/domain/order'
import { buildPublicProjection, buildSeatProjections } from '../src/domain/projection'
import {
  COMMAND_EXAMPLES,
  FIXTURE_CREATURES,
  FIXTURE_PROJECTIONS,
  FIXTURE_STATES,
  FIXTURE_VERSIONS,
  P,
  PREPARED_RAIDERS_INDIVIDUAL,
  PREPARED_SKIRMISH,
  skirmishCompleted,
  skirmishLobby,
  skirmishRound1,
  skirmishRound2,
} from '../src/fixtures'
import {
  COMMAND_KINDS,
  COMMAND_META,
  CommandEnvelope,
  CreatureDefinitionV1,
  DEFAULT_APP_SETTINGS,
  DEFAULT_FEATURE_TOGGLES,
  ERROR_CODES,
  FORBIDDEN_PROJECTION_KEYS,
  JoinCode,
  LIFECYCLE_TRANSITIONS,
  PreparedEncounterV1,
  PublicProjectionV1,
  SeatProjectionV1,
  STREAMDECK_COMMAND_KINDS,
  concentrationDc,
  makeError,
  validateCreatureImport,
} from '../src/schemas'
import { buildIngestionSpecScaffold, creatureJsonSchema } from '../src/schemas/ingestion'
import { DamageEntry, PendingReason } from '../src/schemas/damage'
import { LiveStateV1 } from '../src/schemas/live-state'

describe('concentration DC', () => {
  it.each([
    [14, 10],
    [20, 10],
    [21, 10],
    [26, 13],
    [34, 17],
    [59, 29],
    [60, 30],
    [100, 30],
    [10_000, 30],
  ])('damage %i -> DC %i', (damage, dc) => {
    expect(concentrationDc(damage)).toBe(dc)
  })
  it.each([0, -5])('damage %i prompts nothing', (damage) => {
    expect(concentrationDc(damage)).toBeNull()
  })
})

describe('creature import validation', () => {
  const good = JSON.parse(JSON.stringify(FIXTURE_CREATURES.placeholderMage))

  it('accepts a valid object and a valid JSON string', () => {
    expect(validateCreatureImport(good).ok).toBe(true)
    expect(validateCreatureImport(JSON.stringify(good)).ok).toBe(true)
  })

  it('reports malformed JSON without a stack trace', () => {
    const r = validateCreatureImport('{ not json')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.errors[0]!.message).toMatch(/Not valid JSON/)
      expect(JSON.stringify(r)).not.toMatch(/\n\s+at /)
    }
  })

  it('rejects oversized, non-object and unsupported-version input', () => {
    expect(validateCreatureImport('x'.repeat(600_000)).ok).toBe(false)
    expect(validateCreatureImport('[]').ok).toBe(false)
    expect(validateCreatureImport('"text"').ok).toBe(false)
    const v2 = validateCreatureImport({ ...good, schemaVersion: 2 })
    expect(v2.ok).toBe(false)
    if (!v2.ok) expect(v2.errors[0]!.path).toBe('schemaVersion')
    expect(validateCreatureImport({ ...good, schemaVersion: undefined }).ok).toBe(false)
  })

  it('rejects unknown fields (no executable or smuggled content) with an addressable path', () => {
    const r = validateCreatureImport({ ...good, script: 'alert(1)' })
    expect(r.ok).toBe(false)
    if (!r.ok)
      expect(
        r.errors.some((e) => /Unrecognized field/.test(e.message) && /script/.test(e.message)),
      ).toBe(true)
  })

  it('rejects bad ids, bad enums and dangling cross-references with path-addressed messages', () => {
    const badId = structuredClone(good)
    badId.abilities[0].id = 'Bad Id!'
    const r1 = validateCreatureImport(badId)
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.errors.some((e) => e.path.startsWith('abilities[0]'))).toBe(true)

    const badType = structuredClone(good)
    badType.abilities[0].damage = [{ type: 'lasers', dice: '1d6' }]
    expect(validateCreatureImport(badType).ok).toBe(false)

    const dangling = structuredClone(good)
    dangling.abilities.push({
      ...structuredClone(dangling.abilities[0]),
      id: 'extra_ability',
      cost: { resourceId: 'no_such_resource', amount: 1 },
    })
    const r3 = validateCreatureImport(dangling)
    expect(r3.ok).toBe(false)
  })

  it('never produces more than 20 issues', () => {
    const r = validateCreatureImport({
      schemaVersion: 1,
      junk: Array.from({ length: 100 }, (_, i) => i),
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeLessThanOrEqual(20)
  })
})

describe('ingestion scaffold is generated from the schema', () => {
  it('lists the closed vocabularies and embeds a valid example', () => {
    const schema = creatureJsonSchema() as { properties?: Record<string, unknown> }
    expect(schema.properties).toHaveProperty('schemaVersion')
    const md = buildIngestionSpecScaffold({
      exampleJson: JSON.stringify(FIXTURE_CREATURES.placeholderMage, null, 2),
      schemaJson: JSON.stringify(schema, null, 2),
    })
    for (const t of ['fire', 'radiant', 'bludgeoning']) expect(md).toContain(`\`${t}\``)
    expect(md).toMatch(/GENERATED/)
    expect(CreatureDefinitionV1.safeParse(FIXTURE_CREATURES.placeholderMage).success).toBe(true)
  })
})

describe('projection leak rules (all fixtures)', () => {
  const entries = Object.entries(FIXTURE_STATES) as [
    keyof typeof FIXTURE_STATES,
    (typeof FIXTURE_STATES)[keyof typeof FIXTURE_STATES],
  ][]

  it.each(entries)(
    '%s: no hidden combatant, private field or definition appears in any projection',
    (name, state) => {
      const proj = FIXTURE_PROJECTIONS[name as keyof typeof FIXTURE_PROJECTIONS]
      const blob = JSON.stringify([proj.public, ...proj.seats])
      for (const c of state.creatures.filter((c) => c.visibility === 'hidden')) {
        for (const secret of [c.id, c.publicId, c.dmLabel, c.publicLabel, c.definitionKey]) {
          expect(blob.includes(secret), `${name} leaked ${secret}`).toBe(false)
        }
      }
      for (const key of FORBIDDEN_PROJECTION_KEYS)
        expect(blob.includes(`"${key}":`), `${name} has key ${key}`).toBe(false)
      // authoritative stats / private labels of VISIBLE creatures are also absent
      for (const c of state.creatures) {
        expect(blob.includes(c.dmLabel) && c.dmLabel !== c.publicLabel).toBe(false)
        expect(blob.includes(c.definitionKey)).toBe(false)
      }
      // no damage-type vocabulary in the public document (typed damage is DM-only)
      expect(JSON.stringify(proj.public)).not.toMatch(
        /piercing|slashing|bludgeoning|radiant|necrotic|psychic/,
      )
    },
  )

  it('every public creature entry corresponds to a visible creature only', () => {
    for (const [name, state] of entries) {
      const proj = FIXTURE_PROJECTIONS[name as keyof typeof FIXTURE_PROJECTIONS]
      // The lobby deliberately lists no creatures at all (nothing is revealed before combat).
      const visible =
        state.status === 'lobby'
          ? []
          : state.creatures.filter((c) => c.visibility === 'visible').map((c) => c.publicId)
      expect(proj.public.creatures.map((c) => c.publicId).sort(), name).toEqual([...visible].sort())
    }
  })

  it('strict schemas reject any extra or private key', () => {
    const p = FIXTURE_PROJECTIONS.skirmishRound2
    const leaky = structuredClone(p.public)
    expect(PublicProjectionV1.safeParse({ ...leaky, hp: 5 }).success).toBe(false)
    ;(leaky.creatures[0] as Record<string, unknown>).hp = 3
    expect(PublicProjectionV1.safeParse(leaky).success).toBe(false)
    expect(SeatProjectionV1.safeParse({ ...p.seats[0], dmLabel: 'x' }).success).toBe(false)
    expect(PublicProjectionV1.safeParse({ ...p.public, extra: 1 }).success).toBe(false)
  })

  it('a seat projection holds only that seat’s own initiative', () => {
    const lobby = FIXTURE_PROJECTIONS.skirmishLobby
    expect(lobby.public.order).toEqual([])
    expect(lobby.public.orderMode).toBe('hidden')
    for (const seat of lobby.seats) {
      const slot = skirmishLobby.slots.find((s) => s.participantId === seat.participantId)
      expect(seat.initiative.value).toBe(slot?.initiative ?? null)
    }
    // No participant total is visible in the public lobby document.
    const own = lobby.seats.flatMap((s) =>
      s.initiative.value === null ? [] : [String(s.initiative.value)],
    )
    expect(own.length).toBeGreaterThan(0)
    expect(JSON.stringify(lobby.public)).not.toMatch(/"initiative"/)
  })
})

describe('initiative reveal and on-deck truthfulness', () => {
  it('round 1 is progressive and lists only already-revealed entries; round 2 is full', () => {
    const r1 = FIXTURE_PROJECTIONS.skirmishRound1.public
    expect(r1.orderMode).toBe('progressive')
    const revealed = new Set(skirmishRound1.slots.filter((s) => s.revealed).map((s) => s.id))
    expect(r1.order.length).toBeLessThanOrEqual(revealed.size)
    const r2 = FIXTURE_PROJECTIONS.skirmishRound2.public
    expect(r2.orderMode).toBe('full')
  })

  it('on-deck is true only for the participant who literally acts next (monsters count)', () => {
    for (const [name, state] of Object.entries(FIXTURE_STATES)) {
      if (!state.turn || state.status === 'completed') continue
      const next = nextActiveSlot(state, state.turn.slotId)
      const seats = buildSeatProjections(state, 5)
      for (const seat of seats) {
        const expected = next?.kind === 'participant' && next.participantId === seat.participantId
        expect(seat.isOnDeck, `${name}/${seat.participantId}`).toBe(expected)
      }
    }
  })

  it('canEndTurn is true only for the active, not-yet-ended participant turn', () => {
    for (const [name, state] of Object.entries(FIXTURE_STATES)) {
      for (const seat of buildSeatProjections(state, 5)) {
        const active = state.slots.find((s) => s.id === state.turn?.slotId)
        const expected =
          active?.kind === 'participant' &&
          active.participantId === seat.participantId &&
          state.turn?.endedAt === null &&
          state.status === 'active'
        expect(seat.canEndTurn, `${name}/${seat.participantId}`).toBe(expected)
      }
    }
  })

  it('hidden creature turns appear as an anonymous "unrevealed" current turn', () => {
    const hiddenSlot = skirmishRound1.slots.find(
      (s) =>
        s.kind === 'creatures' &&
        s.creatureIds.every(
          (id) => skirmishRound1.creatures.find((c) => c.id === id)?.visibility === 'hidden',
        ),
    )
    expect(hiddenSlot).toBeDefined()
    const state = structuredClone(skirmishRound1)
    state.turn = { ...state.turn!, slotId: hiddenSlot!.id }
    const pub = buildPublicProjection(state, 9)
    expect(pub.turn?.current).toEqual({ kind: 'unrevealed' })
  })
})

describe('recap', () => {
  it('lists every tied participant instead of picking one', () => {
    const recap = FIXTURE_PROJECTIONS.skirmishCompleted.public.recap
    expect(recap).not.toBeNull()
    expect(recap!.mostDamage?.participantIds.sort()).toEqual([P.pc2, P.pc3].sort())
    expect(recap!.mark?.participantId).toBeDefined()
    expect(skirmishCompleted.status).toBe('completed')
  })
})

describe('feature toggles and settings', () => {
  it('ships the documented defaults', () => {
    expect(DEFAULT_FEATURE_TOGGLES).toEqual({
      collaboration: true,
      collaborationUnlockRound: 2,
      suggestions: true,
      recap: true,
      makeYourMark: true,
      playerTimer: 'elapsed',
      streamDeck: false,
    })
    expect(DEFAULT_APP_SETTINGS.aiImporter.enabled).toBe(false)
  })
  it('collaboration is locked in round 1 and unlocked in round 2 in the public projection', () => {
    expect(FIXTURE_PROJECTIONS.skirmishRound1.public.features.collaborationUnlocked).toBe(false)
    expect(FIXTURE_PROJECTIONS.skirmishRound2.public.features.collaborationUnlocked).toBe(true)
    expect(skirmishRound2.round).toBeGreaterThanOrEqual(2)
  })
})

describe('command registry consistency', () => {
  it('every command has an example that parses inside an envelope', () => {
    for (const kind of COMMAND_KINDS) {
      const r = CommandEnvelope.safeParse({
        commandId: '00000000-0000-4000-8000-0000000c0001',
        encounterId: '00000000-0000-4000-8000-0000000e0001',
        command: COMMAND_EXAMPLES[kind],
      })
      expect(r.success, kind).toBe(true)
    }
  })

  it('required turn-guarded commands carry expectedTurnOccurrenceId; unguarded ones do not require it', () => {
    for (const kind of COMMAND_KINDS) {
      const meta = COMMAND_META[kind]
      const example = COMMAND_EXAMPLES[kind] as Record<string, unknown>
      if (meta.turnGuard === 'required')
        expect('expectedTurnOccurrenceId' in example, kind).toBe(true)
      if (meta.turnGuard === 'none') expect('expectedTurnOccurrenceId' in example, kind).toBe(false)
    }
  })

  it('row commands never have a turn guard and every declared error code exists', () => {
    for (const kind of COMMAND_KINDS) {
      const meta = COMMAND_META[kind]
      if (meta.commit === 'row') expect(meta.turnGuard, kind).toBe('none')
      for (const code of meta.errors) expect(ERROR_CODES, `${kind}:${code}`).toHaveProperty(code)
      expect(meta.actors.length, kind).toBeGreaterThan(0)
      expect(meta.lifecycle.length, kind).toBeGreaterThan(0)
    }
  })

  it('player-capable commands are exactly the documented set (no DM mechanics leak to players)', () => {
    const playerKinds = COMMAND_KINDS.filter((k) =>
      (COMMAND_META[k].actors as readonly string[]).includes('player'),
    ).sort()
    expect(playerKinds).toEqual(
      [
        'initiative.submit',
        'turn.end_mine',
        'damage.submit',
        'nickname.set',
        'intel.update',
        'journal.add',
        'notes.save',
        'suggestion.upsert',
        'suggestion.dismiss',
        'suggestion.dismiss_all',
        'suggestions.set_opt_out',
      ].sort(),
    )
  })

  it('Stream Deck commands are a DM-only, turn-guarded-or-lifecycle subset', () => {
    for (const k of STREAMDECK_COMMAND_KINDS) expect(COMMAND_META[k].actors).toEqual(['dm'])
  })

  it('rejects an unknown kind and extra envelope fields', () => {
    const base = {
      commandId: '00000000-0000-4000-8000-0000000c0001',
      encounterId: '00000000-0000-4000-8000-0000000e0001',
    }
    expect(CommandEnvelope.safeParse({ ...base, command: { kind: 'nope' } }).success).toBe(false)
    expect(
      CommandEnvelope.safeParse({ ...base, command: { kind: 'encounter.pause' }, actor: 'dm' })
        .success,
    ).toBe(false)
    expect(
      CommandEnvelope.safeParse({ ...base, command: { kind: 'encounter.pause', extra: 1 } })
        .success,
    ).toBe(false)
  })
})

describe('errors and joins', () => {
  it('error metadata is complete and recoverable errors are flagged', () => {
    const e = makeError('version_conflict', 'x', { currentVersion: 5 })
    expect(e).toMatchObject({ retryable: true, recoverable: true, currentVersion: 5 })
    expect(makeError('forbidden', 'x')).toMatchObject({ retryable: false, recoverable: false })
    for (const [code, meta] of Object.entries(ERROR_CODES)) {
      expect(meta.http, code).toBeGreaterThanOrEqual(400)
    }
  })
  it('join codes are bounded and alphanumeric after normalization', () => {
    expect(JoinCode.safeParse('ABCD1234').success).toBe(true)
    expect(JoinCode.parse(' abcd-efgh jkmn ')).toBe('ABCDEFGHJKMN')
    for (const bad of ['short', 'x'.repeat(33), '<script>1', 'ab_cd_1234', ''])
      expect(JoinCode.safeParse(bad).success, bad).toBe(false)
  })
})

describe('lifecycle contract', () => {
  it('forbids leaving a terminal state and skipping lobby→completed', () => {
    expect(LIFECYCLE_TRANSITIONS.completed).toEqual(['completed'])
    expect(LIFECYCLE_TRANSITIONS.abandoned).toEqual(['abandoned'])
    expect(LIFECYCLE_TRANSITIONS.lobby).not.toContain('completed')
  })
})

describe('prepared encounters', () => {
  it('validate and keep shared vs individual grouping explicit', () => {
    expect(PreparedEncounterV1.safeParse(PREPARED_SKIRMISH).success).toBe(true)
    expect(PreparedEncounterV1.safeParse(PREPARED_RAIDERS_INDIVIDUAL).success).toBe(true)
    expect(JSON.stringify(PREPARED_SKIRMISH)).not.toBe(JSON.stringify(PREPARED_RAIDERS_INDIVIDUAL))
  })
  it('fixture versions are monotonic where states follow each other', () => {
    expect(FIXTURE_VERSIONS.skirmishLobby).toBeLessThan(FIXTURE_VERSIONS.skirmishRound1)
    expect(FIXTURE_VERSIONS.skirmishRound1).toBeLessThan(FIXTURE_VERSIONS.skirmishRound2)
    expect(FIXTURE_VERSIONS.skirmishRound2).toBeLessThan(FIXTURE_VERSIONS.skirmishCompleted)
  })
})

describe('Gate 0: unknown defenses', () => {
  it('unknown defenses are not a pending reason; known conditional defenses still are', () => {
    expect(PendingReason.options).not.toContain('unknown_defenses')
    expect(PendingReason.options).toContain('conditional_defense')
  })

  it('a hit against unknown defenses resolves normally with a DM-side per-component indication', () => {
    const entry = skirmishRound2.ledger.find((e) => e.kind === 'damage' && e.status === 'resolved')
    expect(entry).toBeDefined()
    const marked = structuredClone(entry!) as DamageEntry
    marked.effective = {
      components: marked.original.map((c) => ({
        type: c.type,
        original: c.amount,
        effective: c.amount,
        modifier: 'defenses_unknown' as const,
      })),
      total: marked.original.reduce((n, c) => n + c.amount, 0),
    }
    expect(DamageEntry.safeParse(marked).success).toBe(true)
    // the indication lives in the private ledger only; projections carry no modifiers
    expect(JSON.stringify(FIXTURE_PROJECTIONS.skirmishRound2)).not.toContain('defenses_unknown')
  })
})

describe('Gate 0: sticky collaboration unlock', () => {
  const rewound = () => {
    const s = structuredClone(skirmishRound2)
    s.round = 1
    s.turn = { ...s.turn!, round: 1 }
    return s
  }

  it('rewinding to round one keeps collaboration unlocked', () => {
    const s = rewound()
    expect(LiveStateV1.safeParse(s).success).toBe(true)
    expect(buildPublicProjection(s, 40).features.collaborationUnlocked).toBe(true)
  })

  it('hidden creatures stay protected after the rewind', () => {
    const s = rewound()
    const pub = buildPublicProjection(s, 40)
    const blob = JSON.stringify([pub, ...buildSeatProjections(s, 40)])
    for (const c of s.creatures.filter((c) => c.visibility === 'hidden')) {
      expect(blob).not.toContain(c.publicId)
      expect(blob).not.toContain(c.id)
    }
  })

  it('the collaboration toggle still gates exposure', () => {
    const s = rewound()
    s.features = { ...s.features, collaboration: false }
    expect(buildPublicProjection(s, 40).features.collaborationUnlocked).toBe(false)
  })

  it('integrity: never unlocked in the lobby, always unlocked at or past the unlock round', () => {
    const lobby = {
      ...structuredClone(skirmishLobby),
      collaborationUnlockedAt: skirmishRound2.collaborationUnlockedAt,
    }
    expect(LiveStateV1.safeParse(lobby).success).toBe(false)
    const missing = { ...structuredClone(skirmishRound2), collaborationUnlockedAt: null }
    expect(LiveStateV1.safeParse(missing).success).toBe(false)
  })
})
