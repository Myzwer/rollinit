import { describe, expect, it } from 'vitest'
import { FIXTURE_STATES, PUBLIC_IDS, nicknameEvents } from '@/fixtures'
import { createMockAdapters, type FixtureScenario } from '@/lib/adapters/mock'
import type { PlayerSnapshot } from '@/schemas/contracts'
import type { PublicTurn } from '@/schemas/projection'
import {
  actingLabel,
  creatureViews,
  currentNicknames,
  elapsedMs,
  formatElapsed,
  initiativeRows,
  markView,
  mySuggestionTo,
  nicknameHistory,
  recapStats,
  screenFor,
  showPersonalTimer,
  turnStartSuggestions,
  turnStatus,
  unorderedCreatures,
} from './view'

async function snap(scenario: FixtureScenario, seatIndex = 0): Promise<PlayerSnapshot> {
  const { adapters } = createMockAdapters({ role: 'player', scenario, seatIndex })
  const res = await adapters.snapshots.fetch('x')
  if (!res.ok || res.value.role !== 'player') throw new Error('expected a player snapshot')
  return res.value
}

const hiddenIn = (scenario: FixtureScenario) =>
  FIXTURE_STATES[scenario].creatures.filter((c) => c.visibility === 'hidden')

describe('initiative view', () => {
  it('round 1 lists only revealed entries, with no placeholder for hidden or unacted combatants', async () => {
    const s = await snap('skirmishRound1', 1)
    const rows = initiativeRows(s)
    expect(rows.map((r) => r.initiative)).toEqual([18, 16, 14, 12])
    expect(rows.find((r) => r.isCurrent)?.title).toBe('Ipsum, Raider 2, Raider 3')
    const text = JSON.stringify(rows)
    for (const c of hiddenIn('skirmishRound1')) {
      expect(text).not.toContain(c.publicId)
      expect(text).not.toContain(c.publicLabel)
    }
    // Character Two (initiative 10) has not acted and is not revealed yet.
    expect(rows.some((r) => r.participantId === s.seat.participantId)).toBe(false)
  })

  it('round 2 shows the full visible order but never hidden creatures', async () => {
    const s = await snap('skirmishRound2')
    const rows = initiativeRows(s)
    expect(rows.map((r) => r.initiative)).toEqual([18, 16, 14, 12, 10, 6])
    expect(rows[0]).toMatchObject({ isMe: true, isCurrent: true, title: 'Character One' })
    for (const c of hiddenIn('skirmishRound2'))
      expect(JSON.stringify(rows)).not.toContain(c.publicId)
  })

  it('the lobby exposes no order at all', async () => {
    expect(initiativeRows(await snap('skirmishLobby'))).toEqual([])
  })

  it('creatures not yet in a revealed entry stay selectable on the battlefield list', async () => {
    const s = await snap('skirmishRound1')
    const ordered = new Set(initiativeRows(s).flatMap((r) => r.creatures.map((c) => c.publicId)))
    for (const c of unorderedCreatures(s)) expect(ordered.has(c.publicId)).toBe(false)
    expect(ordered.size + unorderedCreatures(s).length).toBe(s.public.creatures.length)
  })
})

describe('turn status', () => {
  it('is truthful about on-deck: no early alert across an intervening hidden monster', async () => {
    // Raiders (12) act; a hidden creature (11) is next; Character Two (10) is NOT on deck.
    const s = await snap('skirmishRound1', 1)
    expect(s.seat.isOnDeck).toBe(false)
    expect(turnStatus(s)).toMatchObject({
      kind: 'waiting',
      actingLabel: 'Ipsum, Raider 2, Raider 3',
    })
  })

  it('reports on deck only from the seat projection', async () => {
    const s = await snap('skirmishPendingDamage', 0)
    expect(turnStatus(s).kind).toBe('on_deck')
  })

  it('reports my turn, paused and between-turns states', async () => {
    expect(turnStatus(await snap('skirmishRound2', 0)).kind).toBe('mine')
    expect(turnStatus(await snap('skirmishRound2', 1))).toMatchObject({
      kind: 'waiting',
      actingLabel: 'Character One',
    })
    expect(turnStatus(await snap('skirmishPaused')).kind).toBe('paused')
    expect(turnStatus(await snap('soloLegendaryInterlude')).kind).toBe('between_turns')
    expect(turnStatus(await snap('skirmishLobby')).kind).toBe('lobby')
    expect(turnStatus(await snap('skirmishCompleted')).kind).toBe('completed')
  })

  it('describes an unrevealed actor without identifying it', async () => {
    const s = structuredClone(await snap('skirmishRound1', 1))
    s.public.turn = { ...s.public.turn!, current: { kind: 'unrevealed' } }
    expect(actingLabel(s)).toBe('An unrevealed combatant')
  })
})

describe('personal timer', () => {
  const turn = (over: Partial<PublicTurn>): PublicTurn => ({
    occurrenceId: '00000000-0000-4000-8000-000000000001',
    round: 1,
    startedAt: '2026-12-22T20:00:00Z',
    pausedAt: null,
    accumulatedPauseMs: 0,
    endedAt: null,
    current: { kind: 'unrevealed' },
    betweenTurns: false,
    ...over,
  })
  const t0 = Date.parse('2026-12-22T20:00:00Z')

  it('derives elapsed time from the authoritative start, excluding pauses', () => {
    expect(elapsedMs(turn({}), t0 + 95_000)).toBe(95_000)
    expect(elapsedMs(turn({ accumulatedPauseMs: 20_000 }), t0 + 95_000)).toBe(75_000)
  })

  it('freezes at the pause or end instant and never goes negative', () => {
    expect(elapsedMs(turn({ pausedAt: '2026-12-22T20:00:30Z' }), t0 + 999_000)).toBe(30_000)
    expect(elapsedMs(turn({ endedAt: '2026-12-22T20:01:00Z' }), t0 + 999_000)).toBe(60_000)
    expect(elapsedMs(turn({}), t0 - 5_000)).toBe(0)
  })

  it('formats without jitter-prone units', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(65_400)).toBe('1:05')
    expect(formatElapsed(3_726_000)).toBe('1:02:06')
  })

  it('shows only on my own turn and only when the DM enabled it', async () => {
    const mine = await snap('skirmishRound2', 0)
    expect(showPersonalTimer(mine)).toBe(true)
    expect(showPersonalTimer(await snap('skirmishRound2', 1))).toBe(false)
    const off = structuredClone(mine)
    off.public.features.playerTimer = 'off'
    expect(showPersonalTimer(off)).toBe(false)
  })
})

describe('nicknames', () => {
  it('the latest event wins and history is newest first with attribution', () => {
    expect(currentNicknames(nicknameEvents).get(PUBLIC_IDS.raider1)?.nickname).toBe('Ipsum')
    expect(nicknameHistory(nicknameEvents, PUBLIC_IDS.raider1).map((e) => e.nickname)).toEqual([
      'Ipsum',
      'Lorem',
    ])
  })

  it('players see the nickname while the public label stays available', async () => {
    const raider = creatureViews(await snap('skirmishRound2')).find(
      (c) => c.publicId === PUBLIC_IDS.raider1,
    )
    expect(raider).toMatchObject({ name: 'Ipsum', label: 'Raider 1', nickname: 'Ipsum' })
  })
})

describe('suggestions', () => {
  it('appear only on the recipient’s own active turn for that round', async () => {
    const s = await snap('skirmishRound2', 0)
    expect(turnStartSuggestions(s)).toEqual([]) // fixture targets round 3
    const now = structuredClone(s)
    now.collab.suggestions[0]!.targetRound = now.public.round
    expect(turnStartSuggestions(now)).toHaveLength(1)
    const disabled = structuredClone(now)
    disabled.public.features.suggestionsEnabled = false
    expect(turnStartSuggestions(disabled)).toEqual([])
    const dismissed = structuredClone(now)
    dismissed.collab.suggestions[0]!.status = 'dismissed'
    expect(turnStartSuggestions(dismissed)).toEqual([])
  })

  it('a sender sees their own editable suggestion to a recipient', async () => {
    const sender = await snap('skirmishRound2', 1)
    const recipientId = FIXTURE_STATES.skirmishRound2.participants[0]!.id
    expect(mySuggestionTo(sender, recipientId)?.text).toMatch(/Lorem ipsum/)
    const recipient = await snap('skirmishRound2', 0)
    expect(mySuggestionTo(recipient, sender.seat.participantId)).toBeNull()
  })
})

describe('recap', () => {
  it('names every tied participant and omits nothing the server reported', async () => {
    const s = await snap('skirmishCompleted')
    const stats = recapStats(s.public, s.public.recap!)
    expect(stats.find((x) => x.id === 'most')).toEqual({
      id: 'most',
      label: 'Most damage (tie)',
      value: 'Character Two & Character Three · 27',
    })
    expect(stats.map((x) => x.id)).toEqual([
      'rounds',
      'duration',
      'total',
      'most',
      'largest',
      'defeated',
      'names',
    ])
    expect(markView(s, s.public.recap!)).toEqual({ player: 'Character Two', creature: 'Ipsum' })
  })

  it('omits metrics the server could not attribute', async () => {
    const s = structuredClone(await snap('skirmishCompleted'))
    const recap = {
      ...s.public.recap!,
      mostDamage: null,
      durationSeconds: null,
      nameChanges: null,
      mark: null,
    }
    expect(recapStats(s.public, recap).map((x) => x.id)).toEqual([
      'rounds',
      'total',
      'largest',
      'defeated',
    ])
    expect(markView(s, recap)).toBeNull()
  })
})

describe('screens', () => {
  it('maps lifecycle to the player screen', () => {
    expect(screenFor('lobby')).toBe('lobby')
    expect(screenFor('active')).toBe('live')
    expect(screenFor('paused')).toBe('live')
    expect(screenFor('completed')).toBe('recap')
    expect(screenFor('abandoned')).toBe('recap')
  })
})
