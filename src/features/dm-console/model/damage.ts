import type { DamageEntry, LedgerEntry } from '@/schemas/damage'
import type { LiveStateV1 } from '@/schemas/live-state'
import type { Prompt } from '@/schemas/prompts'
import { titleCase } from './abilities'

/**
 * Damage tab view model: pending adjudications first, then the private chronological ledger.
 * Values are read from authoritative ledger entries; the client never recomputes effective damage.
 */

export type PendingPrompt = Extract<Prompt, { kind: 'damage_adjudication' }>

export interface PendingView {
  entry: DamageEntry
  prompt: PendingPrompt | null
  targetLabel: string
  sourceLabel: string
  originalText: string
  reasonText: string
}

export interface LedgerRowView {
  entry: LedgerEntry
  title: string
  targetLabel: string
  sourceLabel: string
  originalText: string | null
  effectiveText: string | null
  modifiers: string[]
  appliedText: string | null
  statusLabel: string
  voided: boolean
  defensesUnknown: boolean
  reviewReason: string | null
  correctable: boolean
}

const REASONS: Record<NonNullable<DamageEntry['pendingReason']>, string> = {
  conditional_defense: 'A conditional defense may apply',
  damaging_reaction_possible: 'A reaction could change this damage',
}

const MODIFIER_LABELS: Record<string, string> = {
  resistance: 'Resistance',
  vulnerability: 'Vulnerability',
  resistance_and_vulnerability: 'Resistance and vulnerability',
  immunity: 'Immunity',
  manual: 'DM override',
  defenses_unknown: 'Defenses not listed: applied at face value',
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  resolved: 'Applied',
  rejected: 'Rejected',
  voided: 'Voided',
}

export function componentsText(components: { type: string; amount: number }[]): string {
  return components.map((c) => `${c.amount} ${c.type}`).join(' + ')
}

function creatureLabel(state: LiveStateV1, id: string): string {
  const c = state.creatures.find((x) => x.id === id)
  return c ? c.dmLabel : 'Unknown creature'
}

export function sourceLabel(state: LiveStateV1, entry: LedgerEntry): string {
  if (entry.kind !== 'damage') return 'DM'
  const src = entry.source
  if (src.kind === 'dm') return 'DM'
  if (src.kind === 'dm_ally') return `${creatureLabel(state, src.creatureId)} (ally, by DM)`
  return state.participants.find((p) => p.id === src.participantId)?.displayName ?? 'Player'
}

function appliedText(entry: LedgerEntry): string | null {
  if (entry.kind === 'void' || !entry.applied) return null
  const a = entry.applied
  const hp = `HP ${a.hpBefore} → ${a.hpAfter}`
  const temp = a.tempBefore !== a.tempAfter ? ` · temp ${a.tempBefore} → ${a.tempAfter}` : ''
  const over = a.overkill > 0 ? ` · overkill ${a.overkill}` : ''
  return hp + temp + over
}

export function buildPending(state: LiveStateV1): PendingView[] {
  const prompts = new Map(
    state.prompts
      .filter((p): p is PendingPrompt => p.kind === 'damage_adjudication')
      .map((p) => [p.damageEntryId, p]),
  )
  return state.ledger
    .filter((e): e is DamageEntry => e.kind === 'damage' && e.status === 'pending')
    .sort((a, b) => a.seq - b.seq)
    .map((entry) => ({
      entry,
      prompt: prompts.get(entry.id) ?? null,
      targetLabel: creatureLabel(state, entry.targetId),
      sourceLabel: sourceLabel(state, entry),
      originalText: componentsText(entry.original),
      reasonText: entry.pendingReason ? REASONS[entry.pendingReason] : 'Needs a DM decision',
    }))
}

/** Newest first. Pending items are listed separately (they also stay in history, marked pending). */
export function buildHistory(state: LiveStateV1): LedgerRowView[] {
  const voided = new Set(
    state.ledger
      .filter((e) => e.kind === 'void')
      .map((e) => (e.kind === 'void' ? e.voidedEntryId : '')),
  )
  return [...state.ledger]
    .sort((a, b) => b.seq - a.seq)
    .map((entry): LedgerRowView => {
      const isVoided = entry.kind !== 'void' && (entry.status === 'voided' || voided.has(entry.id))
      const base = {
        entry,
        sourceLabel: sourceLabel(state, entry),
        voided: isVoided,
        reviewReason: null as string | null,
        defensesUnknown: false,
        modifiers: [] as string[],
        originalText: null as string | null,
        effectiveText: null as string | null,
        appliedText: appliedText(entry),
        correctable: false,
      }
      switch (entry.kind) {
        case 'damage': {
          const mods = new Set(
            (entry.effective?.components ?? [])
              .map((c) => c.modifier)
              .filter((m) => m !== 'none')
              .map((m) => MODIFIER_LABELS[m] ?? titleCase(m)),
          )
          return {
            ...base,
            title: 'Damage',
            targetLabel: creatureLabel(state, entry.targetId),
            originalText: componentsText(entry.original),
            effectiveText: entry.effective
              ? `${entry.effective.total} effective`
              : entry.status === 'pending'
                ? 'Awaiting decision'
                : null,
            modifiers: [...mods],
            defensesUnknown: (entry.effective?.components ?? []).some(
              (c) => c.modifier === 'defenses_unknown',
            ),
            statusLabel: STATUS_LABELS[isVoided ? 'voided' : entry.status] ?? entry.status,
            reviewReason: entry.reviewFlag?.reason ?? null,
            correctable: !isVoided && entry.status === 'resolved',
          }
        }
        case 'heal':
          return {
            ...base,
            title: `Healed ${entry.amount}`,
            targetLabel: creatureLabel(state, entry.targetId),
            statusLabel: isVoided ? 'Voided' : 'Applied',
          }
        case 'hp_set':
          return {
            ...base,
            title: `Set ${entry.field === 'current' ? 'HP' : entry.field === 'max' ? 'max HP' : 'temp HP'} to ${entry.value}`,
            targetLabel: creatureLabel(state, entry.targetId),
            statusLabel: isVoided ? 'Voided' : 'Checkpoint',
          }
        case 'void': {
          const target = state.ledger.find((e) => e.id === entry.voidedEntryId)
          return {
            ...base,
            title: `Voided entry #${target?.seq ?? '?'}`,
            targetLabel:
              target && 'targetId' in target ? creatureLabel(state, target.targetId) : '',
            statusLabel: 'Correction',
            originalText: entry.reason ?? null,
          }
        }
      }
    })
}

export function formatClock(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
