import { DAMAGE_TYPES, type DamageType } from '@/schemas/common'
import {
  DamageComponents,
  MAX_COMPONENT_AMOUNT,
  MAX_DAMAGE_COMPONENTS,
  type DamageComponent,
} from '@/schemas/damage'

/**
 * Damage cart for ONE hit: typed components that the server records as one damage instance
 * (15 piercing + 12 radiant = one hit). Separate hits are separate submissions, so the cart is
 * cleared after every logged hit and never merges two hits. Amounts are what the table already
 * adjudicated; nothing about the target's defenses is known or computed here.
 */

export interface DraftComponent {
  key: number
  /** Raw text from the input so partially typed values are not lost. */
  amount: string
  type: DamageType | null
}

export interface DamageDraft {
  components: DraftComponent[]
}

let nextKey = 1
export const newComponent = (type: DamageType | null = null): DraftComponent => ({
  key: nextKey++,
  amount: '',
  type,
})

export const emptyDraft = (type: DamageType | null = null): DamageDraft => ({
  components: [newComponent(type)],
})

export function addComponent(draft: DamageDraft): DamageDraft {
  if (draft.components.length >= MAX_DAMAGE_COMPONENTS) return draft
  return { components: [...draft.components, newComponent()] }
}

export function removeComponent(draft: DamageDraft, key: number): DamageDraft {
  if (draft.components.length <= 1) return draft
  return { components: draft.components.filter((c) => c.key !== key) }
}

export interface ComponentError {
  key: number
  amount?: string
  type?: string
}

const INTEGER = /^\d+$/

/** Validates exactly like the shared contract, with plain-language messages per field. */
export function validateDraft(
  draft: DamageDraft,
): { ok: true; components: DamageComponent[] } | { ok: false; errors: ComponentError[] } {
  const errors: ComponentError[] = []
  const components: DamageComponent[] = []
  for (const c of draft.components) {
    const err: ComponentError = { key: c.key }
    const text = c.amount.trim()
    const n = INTEGER.test(text) ? Number(text) : NaN
    if (text === '') err.amount = 'Enter the damage amount.'
    else if (!Number.isSafeInteger(n)) err.amount = 'Use a whole number.'
    else if (n < 1) err.amount = 'Damage must be at least 1.'
    else if (n > MAX_COMPONENT_AMOUNT) err.amount = `At most ${MAX_COMPONENT_AMOUNT}.`
    if (!c.type) err.type = 'Choose a damage type.'
    if (err.amount || err.type) errors.push(err)
    else components.push({ type: c.type as DamageType, amount: n })
  }
  if (errors.length) return { ok: false, errors }
  const parsed = DamageComponents.safeParse(components)
  if (!parsed.success)
    return {
      ok: false,
      errors: [{ key: draft.components[0]?.key ?? 0, amount: 'Check the damage values.' }],
    }
  return { ok: true, components: parsed.data }
}

export function draftTotal(draft: DamageDraft): number {
  return draft.components.reduce((sum, c) => {
    const n = INTEGER.test(c.amount.trim()) ? Number(c.amount.trim()) : 0
    return sum + (Number.isSafeInteger(n) ? n : 0)
  }, 0)
}

export function describeComponents(components: readonly DamageComponent[]): string {
  return components.map((c) => `${c.amount} ${c.type}`).join(' + ')
}

/** Most common types first so the usual hit is one tap; every 2024 type stays available. */
export const COMMON_TYPES: readonly DamageType[] = [
  'slashing',
  'piercing',
  'bludgeoning',
  'fire',
  'radiant',
  'cold',
  'lightning',
  'force',
]
export const OTHER_TYPES: readonly DamageType[] = DAMAGE_TYPES.filter(
  (t) => !COMMON_TYPES.includes(t),
)
