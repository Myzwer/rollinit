import type {
  ExportEnvelopeV1,
  ImportConflictPolicy,
  ImportPlan,
} from '../../src/schemas/export.js'
import type { PreparedEncounterV1 } from '../../src/schemas/library.js'
import type { RestoreWrites } from './_store.js'

/**
 * Pure restore planner. The same function produces the dry-run plan and the writes, so what the
 * owner previews is exactly what is applied.
 *
 * - skip: existing ids are left untouched; settings unchanged.
 * - replace: existing ids are overwritten; settings restored.
 * - import_as_copy: conflicting records get new ids; references from restored prepared
 *   encounters (creatureId, partyCharacterId) follow the copies; settings unchanged.
 *
 * Completed/live encounter history is never part of a backup and is never touched.
 */

export interface ExistingIds {
  creatures: ReadonlySet<string>
  party: ReadonlySet<string>
  prepared: ReadonlySet<string>
}

export function planRestore(
  envelope: ExportEnvelopeV1,
  existing: ExistingIds,
  policy: ImportConflictPolicy,
  opts: { newId: () => string; now: string },
): { plan: ImportPlan; writes: RestoreWrites } {
  const plan: ImportPlan = { create: 0, skip: 0, replace: 0, conflicts: [] }
  const writes: RestoreWrites = { creatures: [], party: [], preparedEncounters: [] }
  const creatureIds = new Map<string, string>()
  const partyIds = new Map<string, string>()

  const decide = (exists: boolean): 'create' | 'skip' | 'replace' | 'copy' => {
    if (!exists) return 'create'
    if (policy === 'skip') return 'skip'
    if (policy === 'replace') return 'replace'
    return 'copy'
  }
  const count = (d: ReturnType<typeof decide>) => {
    if (d === 'skip') plan.skip++
    else if (d === 'replace') plan.replace++
    else plan.create++
  }

  for (const c of envelope.creatures) {
    const exists = existing.creatures.has(c.id)
    if (exists) plan.conflicts.push({ type: 'creature', id: c.id, name: c.definition.name })
    const d = decide(exists)
    count(d)
    if (d === 'skip') continue
    if (d === 'copy') {
      const id = opts.newId()
      creatureIds.set(c.id, id)
      writes.creatures.push({ ...c, id, updatedAt: opts.now })
    } else {
      writes.creatures.push(c)
    }
  }

  for (const p of envelope.party) {
    const exists = existing.party.has(p.id)
    if (exists) plan.conflicts.push({ type: 'party', id: p.id, name: p.characterName })
    const d = decide(exists)
    count(d)
    if (d === 'skip') continue
    if (d === 'copy') {
      const id = opts.newId()
      partyIds.set(p.id, id)
      writes.party.push({ ...p, id, updatedAt: opts.now })
    } else {
      writes.party.push(p)
    }
  }

  const remap = (e: PreparedEncounterV1): PreparedEncounterV1 => ({
    ...e,
    participants: e.participants.map((p) =>
      p.kind === 'roster' && partyIds.has(p.partyCharacterId)
        ? { ...p, partyCharacterId: partyIds.get(p.partyCharacterId)! }
        : p,
    ),
    creatures: e.creatures.map((c) =>
      creatureIds.has(c.creatureId) ? { ...c, creatureId: creatureIds.get(c.creatureId)! } : c,
    ),
  })

  for (const e of envelope.preparedEncounters) {
    const exists = existing.prepared.has(e.id)
    if (exists) plan.conflicts.push({ type: 'encounter', id: e.id, name: e.name })
    const d = decide(exists)
    count(d)
    if (d === 'skip') continue
    if (d === 'copy') {
      writes.preparedEncounters.push({ ...remap(e), id: opts.newId(), updatedAt: opts.now })
    } else {
      writes.preparedEncounters.push(remap(e))
    }
  }

  if (policy === 'replace') writes.settings = envelope.settings
  return { plan, writes }
}
