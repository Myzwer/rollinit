import type { Command, CommandKind } from '../schemas/commands'
import { NS, PUBLIC_IDS, fid } from './ids'
import { C, P, S, occ } from './states'

/** One valid example per command kind (contract documentation + parse tests). */
export const COMMAND_EXAMPLES: { [K in CommandKind]: Extract<Command, { kind: K }> } = {
  'initiative.submit': { kind: 'initiative.submit', initiative: 14 },
  'initiative.set': { kind: 'initiative.set', slotId: S.pc2, initiative: 10 },
  'participant.add_temporary': {
    kind: 'participant.add_temporary',
    displayName: 'Guest Character',
  },
  'combat.begin': { kind: 'combat.begin' },
  'turn.advance': { kind: 'turn.advance', expectedTurnOccurrenceId: occ(4) },
  'turn.end_mine': { kind: 'turn.end_mine', expectedTurnOccurrenceId: occ(9) },
  'turn.select': { kind: 'turn.select', expectedTurnOccurrenceId: occ(9), slotId: S.raiders },
  'round.set': { kind: 'round.set', expectedTurnOccurrenceId: occ(9), round: 3 },
  'interlude.resolve': {
    kind: 'interlude.resolve',
    expectedTurnOccurrenceId: occ(105),
    action: { kind: 'use', creatureId: C.colossus, abilityId: 'legendary_step' },
  },
  'damage.submit': {
    kind: 'damage.submit',
    targetPublicId: PUBLIC_IDS.raider1,
    components: [
      { type: 'piercing', amount: 15 },
      { type: 'radiant', amount: 12 },
    ],
  },
  'damage.resolve': {
    kind: 'damage.resolve',
    damageEntryId: fid(NS.ledger, 9),
    resolution: { kind: 'apply_option', optionId: 'shadow_ward' },
  },
  'damage.void': {
    kind: 'damage.void',
    damageEntryId: fid(NS.ledger, 1),
    reason: 'Entered on wrong target',
  },
  'damage.correct': {
    kind: 'damage.correct',
    damageEntryId: fid(NS.ledger, 1),
    components: [{ type: 'slashing', amount: 8 }],
  },
  'hp.adjust': { kind: 'hp.adjust', creatureId: C.raider1, change: { kind: 'heal', amount: 5 } },
  'ability.mark_used': {
    kind: 'ability.mark_used',
    creatureId: C.colossus,
    abilityId: 'breath_wave',
    expectedTurnOccurrenceId: occ(102),
  },
  'ability.undo_use': {
    kind: 'ability.undo_use',
    creatureId: C.colossus,
    abilityId: 'breath_wave',
  },
  'resource.set': {
    kind: 'resource.set',
    creatureId: C.mage,
    resourceId: 'spell_slots',
    value: { kind: 'counter', current: 2 },
  },
  'concentration.set': {
    kind: 'concentration.set',
    creatureId: C.mage,
    action: { kind: 'start', abilityId: 'warding_veil', label: 'Warding Veil' },
  },
  'creature.confirm_defeat': {
    kind: 'creature.confirm_defeat',
    creatureId: C.raider1,
    markParticipantId: P.pc2,
  },
  'creature.restore': { kind: 'creature.restore', creatureId: C.raider1, hp: 1 },
  'prompt.resolve': {
    kind: 'prompt.resolve',
    promptId: fid(NS.prompt, 1),
    resolution: { outcome: 'maintained' },
  },
  'prompt.defer': { kind: 'prompt.defer', promptId: fid(NS.prompt, 2) },
  'prompt.dismiss': { kind: 'prompt.dismiss', promptId: fid(NS.prompt, 2) },
  'creature.set_visibility': {
    kind: 'creature.set_visibility',
    creatureId: C.shade,
    visibility: 'visible',
  },
  'creature.set_public_label': {
    kind: 'creature.set_public_label',
    creatureId: C.raider1,
    label: 'Raider One',
  },
  'creature.add': {
    kind: 'creature.add',
    creatureRecordId: fid(NS.library, 1),
    count: 2,
    allegiance: 'enemy',
    visibility: 'hidden',
    grouping: 'shared',
    initiative: 9,
  },
  'creature.duplicate': { kind: 'creature.duplicate', creatureId: C.raider1 },
  'creature.remove': { kind: 'creature.remove', creatureId: C.reinforcement, confirm: true },
  'slot.regroup': {
    kind: 'slot.regroup',
    creatureId: C.raider3,
    target: { kind: 'own_slot', initiative: 7 },
  },
  'encounter.pause': { kind: 'encounter.pause' },
  'encounter.resume': { kind: 'encounter.resume' },
  'encounter.end': { kind: 'encounter.end', confirm: true },
  'encounter.abandon': { kind: 'encounter.abandon', confirm: true },
  'award.set': { kind: 'award.set', award: { participantId: P.pc2, creatureId: C.raider1 } },
  'features.set': { kind: 'features.set', patch: { suggestions: false } },
  'seat.release': { kind: 'seat.release', participantId: P.pc2 },
  'encounter.keep': { kind: 'encounter.keep', keep: true },
  'encounter.delete': { kind: 'encounter.delete', confirm: true },
  'nickname.set': {
    kind: 'nickname.set',
    creaturePublicId: PUBLIC_IDS.raider1,
    nickname: 'Lorem Ipsum',
  },
  'intel.update': {
    kind: 'intel.update',
    creaturePublicId: PUBLIC_IDS.raider1,
    expectedRev: 0,
    patch: { suspectedAc: '15?', damageTypeGuesses: { fire: 'vulnerable' } },
  },
  'journal.add': {
    kind: 'journal.add',
    creaturePublicId: PUBLIC_IDS.raider1,
    text: 'Lorem ipsum observation.',
  },
  'notes.save': { kind: 'notes.save', text: 'Lorem ipsum private note.' },
  'suggestion.upsert': {
    kind: 'suggestion.upsert',
    recipientParticipantId: P.pc1,
    text: 'Lorem ipsum suggestion.',
  },
  'suggestion.dismiss': { kind: 'suggestion.dismiss', suggestionId: fid(NS.misc, 50) },
  'suggestion.dismiss_all': { kind: 'suggestion.dismiss_all' },
  'suggestions.set_opt_out': { kind: 'suggestions.set_opt_out', optOut: true },
}
