import type {
  CreatureIntelV1,
  JournalEntryV1,
  NicknameEventV1,
  PrivateNoteV1,
  SuggestionV1,
} from '../schemas/collab'
import { NS, PUBLIC_IDS, at, fid } from './ids'
import { ENCOUNTER_SKIRMISH_ID, P } from './states'

/** Synthetic collaboration data for the skirmish at round 2. All free text is lorem ipsum. */

export const nicknameEvents: NicknameEventV1[] = [
  {
    id: fid(NS.misc, 10),
    encounterId: ENCOUNTER_SKIRMISH_ID,
    creaturePublicId: PUBLIC_IDS.raider1,
    participantId: P.pc1,
    nickname: 'Lorem',
    createdAt: at(270),
  },
  {
    id: fid(NS.misc, 11),
    encounterId: ENCOUNTER_SKIRMISH_ID,
    creaturePublicId: PUBLIC_IDS.raider1,
    participantId: P.pc2,
    nickname: 'Ipsum',
    createdAt: at(290),
  },
]

/** Intentionally WRONG guesses: the engine never corrects them. */
export const intel: CreatureIntelV1[] = [
  {
    schemaVersion: 1,
    encounterId: ENCOUNTER_SKIRMISH_ID,
    creaturePublicId: PUBLIC_IDS.mage,
    suspectedAc: '20?',
    suspectedRange: 'lorem ipsum',
    guessedHp: '100',
    believedBloodied: 'yes',
    believedReactionUsed: 'no',
    damageTypeGuesses: { fire: 'vulnerable', radiant: 'immune' },
    observedTraits: 'Lorem ipsum observed trait.',
    rev: 2,
    updatedByParticipantId: P.pc2,
    updatedAt: at(300),
  },
]

export const journal: JournalEntryV1[] = [
  {
    id: fid(NS.misc, 20),
    encounterId: ENCOUNTER_SKIRMISH_ID,
    creaturePublicId: PUBLIC_IDS.mage,
    participantId: P.pc2,
    text: 'Lorem ipsum journal observation.',
    createdAt: at(295),
  },
]

export const privateNoteForPc1: PrivateNoteV1 = {
  encounterId: ENCOUNTER_SKIRMISH_ID,
  participantId: P.pc1,
  text: 'Lorem ipsum private preparation note (visible to Character One only).',
  updatedAt: at(250),
}

export const suggestion: SuggestionV1 = {
  id: fid(NS.misc, 30),
  encounterId: ENCOUNTER_SKIRMISH_ID,
  senderParticipantId: P.pc2,
  recipientParticipantId: P.pc1,
  targetRound: 3,
  text: 'Lorem ipsum suggestion for the upcoming turn.',
  status: 'pending',
  updatedAt: at(310),
}
