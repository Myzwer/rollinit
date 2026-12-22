import { useSnapshotStore } from '@/lib/stores/snapshot'
import type { Ability } from '@/schemas/creature'
import type { CreatureInstance } from '@/schemas/live-state'
import { useDmCommands } from './useDmCommands'

/** Routine per-creature commands used from the main combat screen. */
export function useCreatureActions() {
  const { run, isBusy } = useDmCommands()
  const snapshots = useSnapshotStore()
  const occurrence = () =>
    snapshots.snapshot?.role === 'dm' ? (snapshots.snapshot.state.turn?.occurrenceId ?? null) : null

  const key = (c: CreatureInstance, what: string) => `${c.id}:${what}`

  function markUsed(c: CreatureInstance, a: Ability) {
    const expected = occurrence()
    return run(
      key(c, `use:${a.id}`),
      {
        kind: 'ability.mark_used',
        creatureId: c.id,
        abilityId: a.id,
        ...(expected ? { expectedTurnOccurrenceId: expected } : {}),
      },
      `${a.name} marked used`,
    )
  }
  function undoUse(c: CreatureInstance, a: Ability) {
    return run(
      key(c, `use:${a.id}`),
      { kind: 'ability.undo_use', creatureId: c.id, abilityId: a.id },
      `${a.name} use undone`,
    )
  }
  function concentrate(c: CreatureInstance, a: Ability) {
    return run(
      key(c, 'concentration'),
      {
        kind: 'concentration.set',
        creatureId: c.id,
        action: { kind: 'start', abilityId: a.id, label: a.name },
      },
      `Concentrating on ${a.name}`,
    )
  }
  function endConcentration(c: CreatureInstance) {
    return run(
      key(c, 'concentration'),
      { kind: 'concentration.set', creatureId: c.id, action: { kind: 'end' } },
      'Concentration ended',
    )
  }
  function setCounter(c: CreatureInstance, resourceId: string, current: number, label: string) {
    return run(
      key(c, `res:${resourceId}`),
      {
        kind: 'resource.set',
        creatureId: c.id,
        resourceId,
        value: { kind: 'counter', current },
      },
      `${label} set to ${current}`,
    )
  }
  function setRecharge(c: CreatureInstance, resourceId: string, ready: boolean, label: string) {
    return run(
      key(c, `res:${resourceId}`),
      { kind: 'resource.set', creatureId: c.id, resourceId, value: { kind: 'recharge', ready } },
      `${label} ${ready ? 'ready' : 'recharging'}`,
    )
  }
  function heal(c: CreatureInstance, amount: number) {
    return run(
      key(c, 'hp'),
      { kind: 'hp.adjust', creatureId: c.id, change: { kind: 'heal', amount } },
      `${c.dmLabel} healed ${amount}`,
    )
  }
  function confirmDefeat(c: CreatureInstance, markParticipantId?: string) {
    return run(
      key(c, 'defeat'),
      {
        kind: 'creature.confirm_defeat',
        creatureId: c.id,
        ...(markParticipantId ? { markParticipantId } : {}),
      },
      `${c.dmLabel} defeated`,
    )
  }
  function restore(c: CreatureInstance, hp?: number) {
    return run(
      key(c, 'defeat'),
      { kind: 'creature.restore', creatureId: c.id, ...(hp ? { hp } : {}) },
      `${c.dmLabel} restored`,
    )
  }

  const busy = (c: CreatureInstance, what: string) => isBusy(key(c, what))

  return {
    markUsed,
    undoUse,
    concentrate,
    endConcentration,
    setCounter,
    setRecharge,
    heal,
    confirmDefeat,
    restore,
    busy,
  }
}
