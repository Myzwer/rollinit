import { z } from 'zod'
import {
  Allegiance,
  IsoTimestamp,
  SchemaVersion1,
  Uuid,
  Visibility,
  boundedInt,
  mediumText,
  shortText,
} from './common.js'
import { CreatureDefinitionV1 } from './creature.js'

/**
 * Persistent preparation data (library, roster, prepared encounters). Owner-only, durable,
 * never age-expires. PCs are display identities only: no HP/AC/passives/class/spells/inventory.
 */

export const CreatureRecordV1 = z.strictObject({
  id: Uuid,
  definition: CreatureDefinitionV1,
  /** Optional private source text kept for reference (never exported to players). */
  privateSourceText: z.string().max(60000).optional(),
  /** Soft delete: snapshots in prepared/live encounters stay valid and referenceable. */
  deletedAt: IsoTimestamp.nullable(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
})
export type CreatureRecordV1 = z.infer<typeof CreatureRecordV1>

export const PartyCharacterV1 = z.strictObject({
  id: Uuid,
  /** Display identity only. */
  characterName: shortText,
  playerName: shortText.optional(),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
})
export type PartyCharacterV1 = z.infer<typeof PartyCharacterV1>

/** A prepared participant: roster reference or a one-encounter temporary PC (not saved to roster). */
export const PreparedParticipant = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('roster'),
    id: Uuid,
    partyCharacterId: Uuid,
    displayName: shortText,
  }),
  z.strictObject({ kind: z.literal('temporary'), id: Uuid, displayName: shortText }),
])

export const PreparedInstance = z.strictObject({
  /** Stable per-instance id: instances keep distinct identity even when sharing a definition. */
  instanceId: Uuid,
  publicLabel: shortText,
  /** DM label defaults to the definition name plus an index. */
  dmLabel: shortText,
  startingHp: boundedInt(1, 100000).optional(),
  note: mediumText.optional(),
  /** Pre-rolled physical initiative for INDIVIDUAL grouping. Null/absent until entered. */
  initiative: boundedInt(-20, 100).nullable(),
})

export const PreparedCreatureEntry = z.strictObject({
  entryId: Uuid,
  /** Library id at snapshot time. Not a foreign key: the snapshot below is authoritative. */
  creatureId: Uuid,
  /** Stable snapshot so later library edits never change a prepared fight. */
  snapshot: CreatureDefinitionV1,
  snapshotTakenAt: IsoTimestamp,
  allegiance: Allegiance,
  visibility: Visibility,
  grouping: z.enum(['individual', 'shared']),
  /** One value per shared group. Used only when grouping === 'shared'. */
  sharedInitiative: boundedInt(-20, 100).nullable(),
  instances: z.array(PreparedInstance).min(1).max(20),
})
export type PreparedCreatureEntry = z.infer<typeof PreparedCreatureEntry>

export const PreparedEncounterV1 = z
  .strictObject({
    schemaVersion: SchemaVersion1,
    id: Uuid,
    name: shortText,
    participants: z.array(PreparedParticipant).max(12),
    creatures: z.array(PreparedCreatureEntry).max(40),
    createdAt: IsoTimestamp,
    updatedAt: IsoTimestamp,
  })
  .superRefine((e, ctx) => {
    const ids = new Set<string>()
    const bump = (id: string, path: (string | number)[]) => {
      if (ids.has(id)) ctx.addIssue({ code: 'custom', path, message: `Duplicate id ${id}.` })
      ids.add(id)
    }
    e.participants.forEach((p, i) => bump(p.id, ['participants', i, 'id']))
    e.creatures.forEach((c, i) => {
      bump(c.entryId, ['creatures', i, 'entryId'])
      c.instances.forEach((inst, j) =>
        bump(inst.instanceId, ['creatures', i, 'instances', j, 'instanceId']),
      )
    })
  })
export type PreparedEncounterV1 = z.infer<typeof PreparedEncounterV1>
