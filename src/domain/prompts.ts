import { MAX_PROMPTS, type Prompt, type PromptOutcome } from '../schemas/prompts.js'
import type { LiveStateV1 } from '../schemas/live-state.js'
import { fail, type Env } from './engine-context.js'

/**
 * Prompt bookkeeping. Prompts are durable state; nothing here deduplicates on reconnect because
 * reconnects never run commands. Dedup applies only when the SAME situation re-occurs (e.g. a
 * new recharge prompt supersedes an older open one for the same resource).
 */

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewPrompt = DistributiveOmit<Prompt, 'id' | 'status' | 'createdAt' | 'round'>

export const isOpen = (p: Prompt) => p.status === 'open' || p.status === 'deferred'

export function addPrompt(state: LiveStateV1, env: Env, input: NewPrompt): Prompt {
  if (state.prompts.length >= MAX_PROMPTS) {
    // Keep the document bounded: drop the oldest closed prompts first, never open ones.
    const closed = state.prompts.filter((p) => !isOpen(p))
    const drop = new Set(closed.slice(0, state.prompts.length - MAX_PROMPTS + 1).map((p) => p.id))
    state.prompts = state.prompts.filter((p) => !drop.has(p.id))
    if (state.prompts.length >= MAX_PROMPTS) fail('ledger_full', 'Too many open prompts.')
  }
  const prompt = {
    ...input,
    id: env.ctx.newId(),
    status: 'open',
    createdAt: env.now,
    round: state.round,
  } as Prompt
  state.prompts.push(prompt)
  return prompt
}

export function closePrompt(
  p: Prompt,
  env: Env,
  status: 'resolved' | 'dismissed' | 'superseded',
  outcome?: PromptOutcome,
  optionId?: string,
): void {
  p.status = status
  if (status === 'resolved' && outcome) {
    p.resolution = { outcome, at: env.now, ...(optionId ? { optionId } : {}) }
  }
}

export function supersedeOpen(state: LiveStateV1, env: Env, match: (p: Prompt) => boolean): void {
  for (const p of state.prompts) if (isOpen(p) && match(p)) closePrompt(p, env, 'superseded')
}

export function findOpenPrompt(state: LiveStateV1, id: string): Prompt {
  const p = state.prompts.find((x) => x.id === id)
  if (!p) fail('target_not_found', 'Prompt not found.')
  if (!isOpen(p)) fail('invalid_command', 'That prompt is already closed.')
  return p
}
