import type { CreatureDefinitionV1 } from '../schemas/creature'

/**
 * Synthetic creature definitions (placeholder names, lorem ipsum flavor). They exercise the
 * schema; they are NOT derived from any published stat block. No copyrighted game text.
 */

const LOREM =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore.'

const noDefenses = {
  resistances: { status: 'none' },
  immunities: { status: 'none' },
  vulnerabilities: { status: 'none' },
} as const

/** 1. Simple enemy (also used as the same-definition multi-instance group). */
export const placeholderRaider: CreatureDefinitionV1 = {
  schemaVersion: 1,
  name: 'Placeholder Raider',
  source: { kind: 'homebrew', label: 'Synthetic fixture' },
  size: 'Medium',
  creatureType: 'Humanoid',
  challengeRating: '1/2',
  hp: { average: 22, formula: '4d8 + 4' },
  ac: { value: 14, note: 'placeholder armor' },
  speeds: { walk: 30 },
  abilityScores: { str: 14, dex: 12, con: 12, int: 8, wis: 10, cha: 8 },
  initiativeBonus: 1,
  defenses: { ...noDefenses },
  abilities: [
    {
      id: 'blade_strike',
      name: 'Blade Strike',
      actionType: 'action',
      summary: 'Melee attack +4, reach 5 ft., one target. 1d8+2 slashing.',
      mechanics: {
        attackBonus: 4,
        range: '5 ft.',
        damage: [{ expression: '1d8+2', type: 'slashing' }],
      },
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'lorem_footwork',
      name: 'Lorem Footwork',
      actionType: 'passive',
      summary: 'Reference only: lorem ipsum movement note.',
      fullText: LOREM,
      tags: ['utility_reference'],
      views: [],
      priority: 'reference_only',
    },
  ],
  resources: [],
  triggers: [],
  summary: 'Simple melee skirmisher. One attack per turn.',
  referenceText: LOREM,
}

/** 3. DM-controlled ally. */
export const placeholderHound: CreatureDefinitionV1 = {
  schemaVersion: 1,
  name: 'Placeholder Hound',
  source: { kind: 'homebrew', label: 'Synthetic fixture' },
  size: 'Medium',
  creatureType: 'Beast',
  hp: { average: 18, formula: '4d8' },
  ac: { value: 13 },
  speeds: { walk: 40 },
  abilityScores: { str: 13, dex: 15, con: 11, int: 3, wis: 12, cha: 6 },
  defenses: { ...noDefenses },
  abilities: [
    {
      id: 'bite',
      name: 'Bite',
      actionType: 'action',
      summary: 'Melee attack +4, reach 5 ft. 1d6+2 piercing.',
      mechanics: {
        attackBonus: 4,
        range: '5 ft.',
        damage: [{ expression: '1d6+2', type: 'piercing' }],
      },
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'lorem_howl',
      name: 'Lorem Howl',
      actionType: 'bonus_action',
      summary: 'Once per encounter. Allies within 30 ft. lorem ipsum.',
      fullText: LOREM,
      tags: ['support_recovery'],
      views: ['offense'],
      priority: 'situational',
      cost: { resourceId: 'howl_use', amount: 1 },
    },
  ],
  resources: [
    { id: 'howl_use', name: 'Lorem Howl', kind: 'limited_use', max: 1, refresh: 'never' },
  ],
  triggers: [],
  referenceText: LOREM,
}

/** 4. Concentrating caster with typed damage, fire resistance and generic spell-slot counters. */
export const placeholderMage: CreatureDefinitionV1 = {
  schemaVersion: 1,
  name: 'Placeholder Mage',
  source: { kind: 'homebrew', label: 'Synthetic fixture' },
  size: 'Medium',
  creatureType: 'Humanoid',
  challengeRating: '3',
  hp: { average: 40, formula: '9d8' },
  ac: { value: 12 },
  speeds: { walk: 30 },
  abilityScores: { str: 9, dex: 14, con: 14, int: 17, wis: 12, cha: 11 },
  saves: { con: 5, int: 6 },
  initiativeBonus: 2,
  defenses: {
    resistances: { status: 'listed', types: ['fire'] },
    immunities: { status: 'none' },
    vulnerabilities: { status: 'none' },
  },
  abilities: [
    {
      id: 'arc_bolt',
      name: 'Arc Bolt',
      actionType: 'action',
      summary: 'Ranged spell attack +6, 120 ft. 3d8 lightning.',
      mechanics: {
        attackBonus: 6,
        range: '120 ft.',
        damage: [{ expression: '3d8', type: 'lightning' }],
      },
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'flame_burst',
      name: 'Flame Burst',
      actionType: 'action',
      summary: '20 ft. radius, DEX save DC 14. 6d6 fire, half on success. Uses 1 slot.',
      mechanics: {
        saveDc: 14,
        saveAbility: 'dex',
        area: '20 ft. radius',
        damage: [{ expression: '6d6', type: 'fire' }],
      },
      fullText: LOREM,
      tags: ['clustered_area'],
      views: ['offense'],
      priority: 'core',
      cost: { resourceId: 'spell_slots', amount: 1 },
      synergies: [
        {
          text: 'Lorem ipsum synergy: pairs well with Warding Veil to stay hard to interrupt.',
          relatedAbilityIds: ['warding_veil'],
        },
      ],
    },
    {
      id: 'warding_veil',
      name: 'Warding Veil',
      actionType: 'action',
      summary: 'Concentration. Lorem ipsum protective effect until concentration ends.',
      fullText: LOREM,
      tags: ['defense_survival'],
      views: ['defense', 'offense'],
      priority: 'situational',
      concentration: true,
      cost: { resourceId: 'spell_slots', amount: 1 },
      ongoingReminder: {
        when: 'creature_turn_start',
        text: 'Lorem ipsum: repeat-save reminder while the veil persists.',
      },
    },
    {
      id: 'counter_flicker',
      name: 'Counter Flicker',
      actionType: 'reaction',
      summary:
        'Reaction: lorem ipsum when hit by an attack. Manual: the app cannot see attack rolls.',
      fullText: LOREM,
      tags: ['defense_survival'],
      views: ['defense'],
      priority: 'situational',
      manualAdjudication: {
        reason: 'Triggers on an attack roll, which is not observable electronically.',
      },
    },
  ],
  resources: [
    {
      id: 'spell_slots',
      name: 'Spell slots (generic)',
      kind: 'generic_counter',
      max: 3,
      initial: 3,
      refresh: 'never',
    },
  ],
  triggers: [
    {
      id: 'veil_lost_cue',
      event: { type: 'concentration_ended', abilityId: 'warding_veil' },
      operation: {
        kind: 'show_cue',
        priority: 'contextual',
        text: 'Lorem ipsum: the veil ends; remove its effect.',
      },
      sourceAbilityId: 'warding_veil',
    },
  ],
  summary: 'Ranged caster. Tracks concentration on Warding Veil; resistant to fire.',
  referenceText: LOREM,
}

/** 5. Solo with legendary + villain abilities, recharge, bonus action and legendary resistance. */
export const placeholderColossus: CreatureDefinitionV1 = {
  schemaVersion: 1,
  name: 'Placeholder Colossus',
  source: { kind: 'homebrew', label: 'Synthetic fixture' },
  size: 'Huge',
  creatureType: 'Construct',
  challengeRating: '12',
  hp: { average: 200, formula: '16d12 + 96' },
  ac: { value: 18 },
  speeds: { walk: 40 },
  abilityScores: { str: 24, dex: 10, con: 22, int: 6, wis: 12, cha: 8 },
  saves: { con: 11, wis: 6 },
  defenses: {
    resistances: { status: 'listed', types: ['bludgeoning', 'piercing', 'slashing'] },
    immunities: { status: 'listed', types: ['poison', 'psychic'] },
    vulnerabilities: { status: 'none' },
    conditionImmunities: ['Charmed', 'Frightened'],
  },
  abilities: [
    {
      id: 'slam',
      name: 'Slam',
      actionType: 'action',
      summary: 'Melee attack +11, reach 10 ft. 2d10+7 bludgeoning. Twice per action.',
      mechanics: {
        attackBonus: 11,
        range: '10 ft.',
        damage: [{ expression: '2d10+7', type: 'bludgeoning' }],
      },
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'breath_wave',
      name: 'Breath Wave (Recharge 5-6)',
      actionType: 'action',
      summary: '60 ft. cone, CON save DC 19. 12d6 thunder, half on success.',
      mechanics: {
        saveDc: 19,
        saveAbility: 'con',
        area: '60 ft. cone',
        damage: [{ expression: '12d6', type: 'thunder' }],
      },
      fullText: LOREM,
      tags: ['clustered_area', 'battlefield_control'],
      views: ['offense'],
      priority: 'core',
      cost: { resourceId: 'breath_recharge', amount: 1 },
    },
    {
      id: 'tail_flick',
      name: 'Tail Flick',
      actionType: 'bonus_action',
      summary: 'Bonus action: lorem ipsum push 10 ft. STR save DC 19.',
      mechanics: { saveDc: 19, saveAbility: 'str' },
      fullText: LOREM,
      tags: ['escape_reposition'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'legendary_step',
      name: 'Legendary Step',
      actionType: 'legendary',
      summary: 'Costs 1. Move up to half speed without provoking. Lorem ipsum.',
      fullText: LOREM,
      tags: ['escape_reposition'],
      views: ['offense'],
      priority: 'core',
      cost: { resourceId: 'legendary_pool', amount: 1 },
    },
    {
      id: 'legendary_sweep',
      name: 'Legendary Sweep',
      actionType: 'legendary',
      summary: 'Costs 2. Lorem ipsum arc attack against creatures within 10 ft.',
      fullText: LOREM,
      tags: ['clustered_area'],
      views: ['offense'],
      priority: 'core',
      cost: { resourceId: 'legendary_pool', amount: 2 },
    },
    {
      id: 'villain_opener',
      name: 'Villain Action 1: Opener',
      actionType: 'villain',
      summary: 'Lorem ipsum opener: reposition and mark nearby foes.',
      fullText: LOREM,
      tags: ['battlefield_control'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'villain_control',
      name: 'Villain Action 2: Crowd Control',
      actionType: 'villain',
      summary: 'Lorem ipsum crowd control: area effect, WIS save DC 17.',
      mechanics: { saveDc: 17, saveAbility: 'wis' },
      fullText: LOREM,
      tags: ['battlefield_control', 'clustered_area'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'villain_ultimate',
      name: 'Villain Action 3: Ultimate',
      actionType: 'villain',
      summary: 'Lorem ipsum ultimate: heavy damage to one target.',
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'lorem_resilience',
      name: 'Lorem Resilience',
      actionType: 'passive',
      summary:
        'Legendary Resistance (3/encounter): lorem ipsum, turn a failed save into a success.',
      fullText: LOREM,
      tags: ['defense_survival'],
      views: ['defense'],
      priority: 'core',
    },
  ],
  resources: [
    {
      id: 'legendary_pool',
      name: 'Legendary Actions',
      kind: 'legendary_actions',
      max: 3,
      refresh: 'start_of_own_turn',
    },
    {
      id: 'legendary_resist',
      name: 'Legendary Resistance',
      kind: 'legendary_resistance',
      max: 3,
      refresh: 'never',
    },
    {
      id: 'breath_recharge',
      name: 'Breath Wave',
      kind: 'recharge',
      threshold: 5,
      startsReady: true,
    },
    {
      id: 'villain_set',
      name: 'Villain Actions',
      kind: 'villain_actions',
      actionAbilityIds: ['villain_opener', 'villain_control', 'villain_ultimate'],
      perRoundLimit: 1,
      recommendedOrder: ['villain_opener', 'villain_control', 'villain_ultimate'],
    },
  ],
  triggers: [
    {
      id: 'breath_recharge_check',
      event: { type: 'creature_turn_start' },
      operation: { kind: 'prompt_recharge', resourceId: 'breath_recharge' },
      sourceAbilityId: 'breath_wave',
    },
  ],
  summary: 'Solo bruiser with legendary actions, villain actions and a recharge breath.',
  dmNote: 'Lorem ipsum creature-specific note.',
  referenceText: LOREM,
}

/** 6. Conditional defense + damage-type trigger (radiant), bloodied cue. */
export const placeholderShade: CreatureDefinitionV1 = {
  schemaVersion: 1,
  name: 'Placeholder Shade',
  source: { kind: 'homebrew', label: 'Synthetic fixture' },
  size: 'Medium',
  creatureType: 'Undead',
  challengeRating: '4',
  hp: { average: 45, formula: '10d8' },
  ac: { value: 15 },
  speeds: { walk: 0, fly: 40 },
  abilityScores: { str: 6, dex: 16, con: 12, int: 12, wis: 12, cha: 14 },
  defenses: {
    resistances: { status: 'listed', types: ['necrotic'] },
    immunities: { status: 'listed', types: ['poison'] },
    vulnerabilities: { status: 'none' },
    conditional: [
      {
        id: 'shadow_ward',
        text: 'Lorem ipsum: while in dim light or darkness, the shade has resistance to radiant damage.',
        effect: 'resistance',
        damageTypes: ['radiant'],
        approval: 'dm_required',
      },
    ],
  },
  abilities: [
    {
      id: 'chill_touch',
      name: 'Chill Touch',
      actionType: 'action',
      summary: 'Melee attack +5, reach 5 ft. 2d6+3 necrotic.',
      mechanics: {
        attackBonus: 5,
        range: '5 ft.',
        damage: [{ expression: '2d6+3', type: 'necrotic' }],
      },
      fullText: LOREM,
      tags: ['single_target'],
      views: ['offense'],
      priority: 'core',
    },
    {
      id: 'shadow_ward_trait',
      name: 'Shadow Ward',
      actionType: 'passive',
      summary: 'Conditional radiant resistance (light level). DM adjudicates.',
      fullText: LOREM,
      tags: ['defense_survival'],
      views: ['defense'],
      priority: 'core',
      manualAdjudication: {
        reason: 'Depends on light level at the table; not observable electronically.',
      },
    },
  ],
  resources: [],
  triggers: [
    {
      id: 'radiant_flare_cue',
      event: { type: 'damage_received', damageType: 'radiant', minimumEffective: 1 },
      operation: {
        kind: 'show_cue',
        priority: 'contextual',
        text: 'Lorem ipsum: radiant damage disrupts the shade; consider its reaction.',
      },
      sourceAbilityId: 'shadow_ward_trait',
    },
    {
      id: 'bloodied_cue',
      event: { type: 'health_threshold', threshold: { kind: 'bloodied' } },
      operation: {
        kind: 'show_cue',
        priority: 'contextual',
        text: 'Lorem ipsum: bloodied behaviour change.',
      },
    },
  ],
  flags: [
    {
      code: 'manual_reference',
      message: 'Shadow Ward depends on light level; always DM-adjudicated.',
      abilityId: 'shadow_ward_trait',
    },
  ],
  referenceText: LOREM,
}

export const FIXTURE_CREATURES = {
  placeholderRaider,
  placeholderHound,
  placeholderMage,
  placeholderColossus,
  placeholderShade,
} as const
