import type { LiveStateV1 } from '@/schemas/live-state'
import type { Prompt } from '@/schemas/prompts'

/**
 * Interruption hierarchy (DESIGN.md): silent for ordinary updates, an attention list for
 * opportunities, and at most ONE urgent modal for a genuinely time-sensitive decision.
 */

export const isUnresolved = (p: Prompt) => p.status === 'open' || p.status === 'deferred'

/** The single urgent prompt to show as a modal: the oldest OPEN (not deferred) modal prompt. */
export function urgentPrompt(state: LiveStateV1, snoozed: readonly string[] = []): Prompt | null {
  return (
    state.prompts
      .filter((p) => p.status === 'open' && p.priority === 'modal' && !snoozed.includes(p.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
  )
}

export type AttentionItem =
  | { kind: 'prompt'; prompt: Prompt; creatureLabel: string | null; deferred: boolean }
  | { kind: 'defeat'; creatureId: string; creatureLabel: string }
  | { kind: 'pending_damage'; count: number }

/**
 * Ordered attention list. Damage adjudications are summarized as one entry that opens the
 * Damage tab; the urgent modal prompt is excluded while it is on screen.
 */
export function attentionItems(state: LiveStateV1, excludePromptId?: string): AttentionItem[] {
  const label = (id?: string) =>
    id ? (state.creatures.find((c) => c.id === id)?.dmLabel ?? null) : null
  const items: AttentionItem[] = []

  const pendingDamage = state.ledger.filter(
    (e) => e.kind === 'damage' && e.status === 'pending',
  ).length
  if (pendingDamage > 0) items.push({ kind: 'pending_damage', count: pendingDamage })

  const prompts = state.prompts
    .filter(isUnresolved)
    .filter((p) => p.kind !== 'damage_adjudication' && p.id !== excludePromptId)
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority === 'modal' ? -1 : 1
      return a.createdAt.localeCompare(b.createdAt)
    })
  for (const p of prompts) {
    items.push({
      kind: 'prompt',
      prompt: p,
      creatureLabel: label(p.creatureId),
      deferred: p.status === 'deferred',
    })
  }

  const promptedDefeats = new Set(
    state.prompts
      .filter((p) => p.kind === 'defeat_confirmation' && isUnresolved(p))
      .map((p) => p.creatureId),
  )
  for (const c of state.creatures) {
    if (c.defeat === 'flagged' && !promptedDefeats.has(c.id)) {
      items.push({ kind: 'defeat', creatureId: c.id, creatureLabel: c.dmLabel })
    }
  }
  return items
}

/** Damage tab badge: unresolved items only (routine damage never lights it). */
export function damageAttentionCount(state: LiveStateV1): number {
  const pending = state.ledger.filter((e) => e.kind === 'damage' && e.status === 'pending').length
  const reviews = state.prompts.filter(
    (p) => p.kind === 'correction_review' && isUnresolved(p),
  ).length
  return pending + reviews
}

export const PROMPT_TITLES: Record<Prompt['kind'], string> = {
  damage_adjudication: 'Damage needs a decision',
  concentration_check: 'Concentration check',
  recharge_check: 'Recharge roll',
  end_turn_reminder: 'Unused options this turn',
  defeat_confirmation: 'Confirm defeat',
  cue: 'Creature cue',
  ongoing_effect: 'Ongoing effect',
  correction_review: 'Review a correction',
}
