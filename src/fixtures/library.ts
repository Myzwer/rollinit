import type { CreatureRecordV1, PartyCharacterV1, PreparedEncounterV1 } from '../schemas/library'
import {
  placeholderColossus,
  placeholderHound,
  placeholderMage,
  placeholderRaider,
  placeholderShade,
} from './creatures'
import { NS, at, fid } from './ids'

/** Synthetic library records, roster and prepared encounters. No real players or characters. */

const record = (n: number, definition: CreatureRecordV1['definition']): CreatureRecordV1 => ({
  id: fid(NS.library, n),
  definition,
  deletedAt: null,
  createdAt: at(-86400),
  updatedAt: at(-86400),
})

export const LIBRARY_RECORDS = {
  raider: record(1, placeholderRaider),
  hound: record(2, placeholderHound),
  mage: record(3, placeholderMage),
  colossus: record(4, placeholderColossus),
  shade: record(5, placeholderShade),
} as const

const party = (n: number, characterName: string, playerName: string): PartyCharacterV1 => ({
  id: fid(NS.party, n),
  characterName,
  playerName,
  createdAt: at(-86400),
  updatedAt: at(-86400),
})

/** Placeholder roster: display identities only (no HP/AC/class/spells/inventory). */
export const PARTY_ROSTER: PartyCharacterV1[] = [
  party(1, 'Character One', 'Player One'),
  party(2, 'Character Two', 'Player Two'),
  party(3, 'Character Three', 'Player Three'),
  party(4, 'Character Four', 'Player Four'), // not attending in the fixtures
]

const instance = (n: number, label: string, initiative: number | null) => ({
  instanceId: fid(NS.preparedInstance, n),
  publicLabel: label,
  dmLabel: label.replace('Raider', 'Placeholder Raider'),
  initiative,
})

/** Roster PCs + a temporary PC, allied hound, three raiders sharing one initiative, a hidden shade. */
export const PREPARED_SKIRMISH: PreparedEncounterV1 = {
  schemaVersion: 1,
  id: fid(NS.misc, 1),
  name: 'Fixture Skirmish',
  participants: [
    {
      kind: 'roster',
      id: fid(NS.participant, 1),
      partyCharacterId: fid(NS.party, 1),
      displayName: 'Character One',
    },
    {
      kind: 'roster',
      id: fid(NS.participant, 2),
      partyCharacterId: fid(NS.party, 2),
      displayName: 'Character Two',
    },
    { kind: 'temporary', id: fid(NS.participant, 3), displayName: 'Character Three' },
  ],
  creatures: [
    {
      entryId: fid(NS.preparedEntry, 1),
      creatureId: LIBRARY_RECORDS.hound.id,
      snapshot: placeholderHound,
      snapshotTakenAt: at(-3600),
      allegiance: 'ally',
      visibility: 'visible',
      grouping: 'individual',
      sharedInitiative: null,
      instances: [{ ...instance(1, 'Hound 1', 14), dmLabel: 'Placeholder Hound' }],
    },
    {
      entryId: fid(NS.preparedEntry, 2),
      creatureId: LIBRARY_RECORDS.raider.id,
      snapshot: placeholderRaider,
      snapshotTakenAt: at(-3600),
      allegiance: 'enemy',
      visibility: 'visible',
      grouping: 'shared',
      sharedInitiative: 12,
      instances: [
        instance(2, 'Raider 1', null),
        instance(3, 'Raider 2', null),
        instance(4, 'Raider 3', null),
      ],
    },
    {
      entryId: fid(NS.preparedEntry, 3),
      creatureId: LIBRARY_RECORDS.mage.id,
      snapshot: placeholderMage,
      snapshotTakenAt: at(-3600),
      allegiance: 'enemy',
      visibility: 'visible',
      grouping: 'individual',
      sharedInitiative: null,
      instances: [{ ...instance(5, 'Caster 1', 16), dmLabel: 'Placeholder Mage' }],
    },
    {
      entryId: fid(NS.preparedEntry, 4),
      creatureId: LIBRARY_RECORDS.shade.id,
      snapshot: placeholderShade,
      snapshotTakenAt: at(-3600),
      allegiance: 'enemy',
      visibility: 'hidden',
      grouping: 'individual',
      sharedInitiative: null,
      instances: [
        { ...instance(6, 'Shape 1', 11), dmLabel: 'Placeholder Shade', note: 'Lorem ipsum note.' },
      ],
    },
  ],
  createdAt: at(-3600),
  updatedAt: at(-1800),
}

/** Same definition x3 with INDIVIDUAL initiatives (one value intentionally missing). */
export const PREPARED_RAIDERS_INDIVIDUAL: PreparedEncounterV1 = {
  schemaVersion: 1,
  id: fid(NS.misc, 2),
  name: 'Fixture Raiders (individual initiative)',
  participants: [
    {
      kind: 'roster',
      id: fid(NS.participant, 1),
      partyCharacterId: fid(NS.party, 1),
      displayName: 'Character One',
    },
  ],
  creatures: [
    {
      entryId: fid(NS.preparedEntry, 10),
      creatureId: LIBRARY_RECORDS.raider.id,
      snapshot: placeholderRaider,
      snapshotTakenAt: at(-3600),
      allegiance: 'enemy',
      visibility: 'visible',
      grouping: 'individual',
      sharedInitiative: null,
      instances: [
        instance(11, 'Raider 1', 12),
        instance(12, 'Raider 2', 9),
        instance(13, 'Raider 3', null),
      ],
    },
  ],
  createdAt: at(-3600),
  updatedAt: at(-3600),
}
