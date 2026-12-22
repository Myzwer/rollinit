import type { Allegiance, Visibility } from '@/schemas/common'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import { formatZodIssues, type ImportIssue } from '@/schemas/import'
import {
  PreparedEncounterV1,
  type CreatureRecordV1,
  type PartyCharacterV1,
  type PreparedCreatureEntry,
} from '@/schemas/library'
import { canonicalJson, cloneData } from './canonical'

/**
 * Pure encounter-builder transitions. Every function returns a new draft; nothing mutates its
 * input, so the Pinia draft store can simply replace its value and tests stay trivial.
 */

export type PreparedParticipant = PreparedEncounterV1['participants'][number]
export type PreparedInstance = PreparedCreatureEntry['instances'][number]
export type Grouping = PreparedCreatureEntry['grouping']

export interface EncounterDraft {
  id: string
  name: string
  participants: PreparedParticipant[]
  creatures: PreparedCreatureEntry[]
  /** Set once the encounter has been saved at least once. */
  createdAt: string | null
}

export type NewId = () => string

export const MAX_QUANTITY = 20
export const INITIATIVE_MIN = -20
export const INITIATIVE_MAX = 100
export const MAX_PARTICIPANTS = 12
export const MAX_CREATURE_ENTRIES = 40

export function emptyDraft(newId: NewId): EncounterDraft {
  return { id: newId(), name: '', participants: [], creatures: [], createdAt: null }
}

export function draftFromPrepared(p: PreparedEncounterV1): EncounterDraft {
  const copy = cloneData(p)
  return {
    id: copy.id,
    name: copy.name,
    participants: copy.participants,
    creatures: copy.creatures,
    createdAt: copy.createdAt,
  }
}

// ---- Participants -----------------------------------------------------------------------------

export function isRosterSelected(draft: EncounterDraft, partyCharacterId: string): boolean {
  return draft.participants.some(
    (p) => p.kind === 'roster' && p.partyCharacterId === partyCharacterId,
  )
}

export function toggleRosterCharacter(
  draft: EncounterDraft,
  pc: PartyCharacterV1,
  newId: NewId,
): EncounterDraft {
  if (isRosterSelected(draft, pc.id)) {
    return {
      ...draft,
      participants: draft.participants.filter(
        (p) => !(p.kind === 'roster' && p.partyCharacterId === pc.id),
      ),
    }
  }
  if (draft.participants.length >= MAX_PARTICIPANTS) return draft
  return {
    ...draft,
    participants: [
      ...draft.participants,
      { kind: 'roster', id: newId(), partyCharacterId: pc.id, displayName: pc.characterName },
    ],
  }
}

/** A one-encounter player-controlled participant. Never written to the roster. */
export function addTemporaryParticipant(
  draft: EncounterDraft,
  displayName: string,
  newId: NewId,
): EncounterDraft {
  const name = displayName.trim()
  if (!name || draft.participants.length >= MAX_PARTICIPANTS) return draft
  return {
    ...draft,
    participants: [
      ...draft.participants,
      { kind: 'temporary', id: newId(), displayName: name.slice(0, 120) },
    ],
  }
}

export function removeParticipant(draft: EncounterDraft, participantId: string): EncounterDraft {
  return { ...draft, participants: draft.participants.filter((p) => p.id !== participantId) }
}

// ---- Labels -------------------------------------------------------------------------------------

/**
 * Generic public label base. Uses the broad creature type ("Undead", "Beast"), never the
 * creature's name, so a default label reveals nothing about hidden mechanics.
 */
export function publicLabelBase(definition: CreatureDefinitionV1): string {
  const type = definition.creatureType?.trim().split(/[\s(,]/)[0] ?? ''
  if (!type) return 'Creature'
  return type.charAt(0).toUpperCase() + type.slice(1).toLowerCase()
}

function nextIndex(labels: string[], base: string): number {
  const used = new Set<number>()
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`)
  for (const l of labels) {
    const m = re.exec(l)
    if (m) used.add(Number(m[1]))
  }
  let n = 1
  while (used.has(n)) n++
  return n
}

function allInstances(draft: EncounterDraft): PreparedInstance[] {
  return draft.creatures.flatMap((c) => c.instances)
}

function makeInstance(
  draft: EncounterDraft,
  definition: CreatureDefinitionV1,
  extra: PreparedInstance[],
  newId: NewId,
): PreparedInstance {
  const existing = [...allInstances(draft), ...extra]
  const base = publicLabelBase(definition)
  const publicLabel = `${base} ${nextIndex(
    existing.map((i) => i.publicLabel),
    base,
  )}`
  const dmBase = definition.name.slice(0, 110)
  const dmLabel = `${dmBase} ${nextIndex(
    existing.map((i) => i.dmLabel),
    dmBase,
  )}`
  return { instanceId: newId(), publicLabel, dmLabel, initiative: null }
}

// ---- Creature entries ----------------------------------------------------------------------------

export function addCreature(
  draft: EncounterDraft,
  record: CreatureRecordV1,
  opts: { now: string; newId: NewId; allegiance?: Allegiance },
): EncounterDraft {
  if (draft.creatures.length >= MAX_CREATURE_ENTRIES) return draft
  const definition = cloneData(record.definition)
  const entry: PreparedCreatureEntry = {
    entryId: opts.newId(),
    creatureId: record.id,
    snapshot: definition,
    snapshotTakenAt: opts.now,
    allegiance: opts.allegiance ?? 'enemy',
    visibility: 'visible',
    grouping: 'individual',
    sharedInitiative: null,
    instances: [makeInstance(draft, definition, [], opts.newId)],
  }
  return { ...draft, creatures: [...draft.creatures, entry] }
}

function mapEntry(
  draft: EncounterDraft,
  entryId: string,
  fn: (e: PreparedCreatureEntry) => PreparedCreatureEntry,
): EncounterDraft {
  return {
    ...draft,
    creatures: draft.creatures.map((e) => (e.entryId === entryId ? fn(e) : e)),
  }
}

export function removeEntry(draft: EncounterDraft, entryId: string): EncounterDraft {
  return { ...draft, creatures: draft.creatures.filter((e) => e.entryId !== entryId) }
}

/**
 * Change quantity while keeping existing instances (ids, labels, initiative, overrides) intact.
 * New instances get fresh ids and generic labels; removal drops instances from the end.
 * Dropping to one instance turns a shared group back into an individual slot, carrying the
 * shared value to the remaining instance when it has none.
 */
export function setQuantity(
  draft: EncounterDraft,
  entryId: string,
  quantity: number,
  newId: NewId,
): EncounterDraft {
  const target = Math.max(1, Math.min(MAX_QUANTITY, Math.trunc(quantity) || 1))
  return mapEntry(draft, entryId, (e) => {
    let instances = e.instances.slice(0, target)
    const added: PreparedInstance[] = []
    while (instances.length + added.length < target) {
      added.push(makeInstance(draft, e.snapshot, added, newId))
    }
    instances = [...instances, ...added]
    if (target === 1 && e.grouping === 'shared') {
      const only = instances[0]!
      return {
        ...e,
        grouping: 'individual',
        instances: [{ ...only, initiative: only.initiative ?? e.sharedInitiative }],
      }
    }
    return { ...e, instances }
  })
}

/**
 * Shared: one initiative slot for the group. Individual: one slot per instance.
 * Values are preserved across toggles: per-instance values stay on the instances, and the
 * shared value stays on the entry. Turning shared on adopts the instances' common value when
 * they all agree; otherwise the shared value stays empty and must be entered before start.
 */
export function setGrouping(
  draft: EncounterDraft,
  entryId: string,
  grouping: Grouping,
): EncounterDraft {
  return mapEntry(draft, entryId, (e) => {
    if (e.grouping === grouping) return e
    if (grouping === 'shared') {
      const values = e.instances.map((i) => i.initiative)
      const first = values[0] ?? null
      const common = first !== null && values.every((v) => v === first) ? first : null
      return { ...e, grouping, sharedInitiative: e.sharedInitiative ?? common }
    }
    return { ...e, grouping }
  })
}

export function updateEntry(
  draft: EncounterDraft,
  entryId: string,
  patch: { allegiance?: Allegiance; visibility?: Visibility; sharedInitiative?: number | null },
): EncounterDraft {
  return mapEntry(draft, entryId, (e) => ({ ...e, ...patch }))
}

export interface InstancePatch {
  publicLabel?: string
  dmLabel?: string
  startingHp?: number | null
  note?: string
  initiative?: number | null
}

export function updateInstance(
  draft: EncounterDraft,
  entryId: string,
  instanceId: string,
  patch: InstancePatch,
): EncounterDraft {
  return mapEntry(draft, entryId, (e) => ({
    ...e,
    instances: e.instances.map((i) => {
      if (i.instanceId !== instanceId) return i
      const next: PreparedInstance = { ...i }
      if (patch.publicLabel !== undefined) next.publicLabel = patch.publicLabel
      if (patch.dmLabel !== undefined) next.dmLabel = patch.dmLabel
      if (patch.initiative !== undefined) next.initiative = patch.initiative
      if (patch.startingHp !== undefined) {
        if (patch.startingHp === null) delete next.startingHp
        else next.startingHp = patch.startingHp
      }
      if (patch.note !== undefined) {
        const note = patch.note.trim()
        if (note) next.note = note
        else delete next.note
      }
      return next
    }),
  }))
}

// ---- Snapshots ------------------------------------------------------------------------------------

export type SnapshotStatus = 'current' | 'library_changed' | 'library_deleted'

/** Compare an entry's frozen snapshot with the current library definition. */
export function snapshotStatus(
  entry: PreparedCreatureEntry,
  records: ReadonlyMap<string, CreatureRecordV1>,
): SnapshotStatus {
  const rec = records.get(entry.creatureId)
  if (!rec || rec.deletedAt !== null) return 'library_deleted'
  return canonicalJson(rec.definition) === canonicalJson(entry.snapshot)
    ? 'current'
    : 'library_changed'
}

/** Explicit, opt-in refresh of one entry's snapshot from the library. Instances are kept. */
export function refreshSnapshot(
  draft: EncounterDraft,
  entryId: string,
  record: CreatureRecordV1,
  now: string,
): EncounterDraft {
  return mapEntry(draft, entryId, (e) =>
    e.creatureId === record.id
      ? { ...e, snapshot: cloneData(record.definition), snapshotTakenAt: now }
      : e,
  )
}

// ---- Validation / persistence ---------------------------------------------------------------------

export type DraftResult =
  { ok: true; encounter: PreparedEncounterV1 } | { ok: false; issues: ImportIssue[] }

export function draftToPrepared(draft: EncounterDraft, now: string): DraftResult {
  const candidate = {
    schemaVersion: 1,
    id: draft.id,
    name: draft.name.trim(),
    participants: draft.participants,
    creatures: draft.creatures,
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
  const issues: ImportIssue[] = []
  if (!candidate.name) issues.push({ path: 'name', message: 'Give the encounter a name.' })
  const parsed = PreparedEncounterV1.safeParse(candidate)
  if (!parsed.success) {
    for (const i of formatZodIssues(parsed.error)) {
      if (i.path === 'name' && issues.some((x) => x.path === 'name')) continue
      issues.push(i)
    }
  }
  if (issues.length || !parsed.success) return { ok: false, issues }
  return { ok: true, encounter: parsed.data }
}

export interface MissingInitiative {
  entryId: string
  label: string
}

/** Initiative values still empty. Allowed until launch; the DM fills them in the lobby. */
export function missingInitiatives(p: Pick<PreparedEncounterV1, 'creatures'>): MissingInitiative[] {
  const out: MissingInitiative[] = []
  for (const e of p.creatures) {
    if (e.grouping === 'shared') {
      if (e.sharedInitiative === null) {
        out.push({ entryId: e.entryId, label: `${e.snapshot.name} (shared group)` })
      }
    } else {
      for (const i of e.instances) {
        if (i.initiative === null) out.push({ entryId: e.entryId, label: i.dmLabel })
      }
    }
  }
  return out
}

/** Parse an initiative field. Empty means "not rolled yet". */
export function parseInitiative(
  raw: string,
): { ok: true; value: number | null } | { ok: false; message: string } {
  const s = raw.trim()
  if (s === '') return { ok: true, value: null }
  if (!/^-?\d+$/.test(s)) return { ok: false, message: 'Whole number only.' }
  const n = Number(s)
  if (n < INITIATIVE_MIN || n > INITIATIVE_MAX) {
    return { ok: false, message: `Between ${INITIATIVE_MIN} and ${INITIATIVE_MAX}.` }
  }
  return { ok: true, value: n }
}

/** Duplicate with fresh ids throughout; snapshots, labels and pre-rolls are copied. */
export function duplicatePrepared(
  p: PreparedEncounterV1,
  newId: NewId,
  now: string,
): PreparedEncounterV1 {
  const copy = cloneData(p)
  const suffix = ' (copy)'
  return {
    ...copy,
    id: newId(),
    name: `${copy.name.slice(0, 120 - suffix.length)}${suffix}`,
    participants: copy.participants.map((pp) => ({ ...pp, id: newId() })),
    creatures: copy.creatures.map((e) => ({
      ...e,
      entryId: newId(),
      instances: e.instances.map((i) => ({ ...i, instanceId: newId() })),
    })),
    createdAt: now,
    updatedAt: now,
  }
}

export function countCombatants(p: Pick<PreparedEncounterV1, 'creatures'>): {
  enemies: number
  allies: number
  hidden: number
} {
  let enemies = 0
  let allies = 0
  let hidden = 0
  for (const e of p.creatures) {
    const n = e.instances.length
    if (e.allegiance === 'ally') allies += n
    else enemies += n
    if (e.visibility === 'hidden') hidden += n
  }
  return { enemies, allies, hidden }
}
