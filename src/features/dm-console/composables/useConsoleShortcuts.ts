import { computed, type Ref } from 'vue'
import { useShortcuts, type Shortcut } from '@/lib/shortcuts/useShortcuts'
import type { DmSnapshot } from '@/schemas/contracts'
import { buildInitiative, creatureOrder } from '../model/initiative'
import type { StatsMode } from '../model/inspection'
import { useDmConsoleStore } from '../store'

/**
 * DM console keyboard map. Single keys so a Stream Deck "Hotkey" action can trigger them while
 * the console window is focused. Every key calls the same handler as its visible button; the
 * shared dispatcher ignores keys while typing or while a modal is open, and ignores auto-repeat.
 */
export function consoleShortcuts(deps: {
  snapshot: Ref<DmSnapshot | null>
  requestNext: () => void
  togglePause: () => void
}): Shortcut[] {
  const store = useDmConsoleStore()
  const mode = (m: StatsMode) => () => {
    store.tab = 'stats'
    store.overridesOpen = false
    store.setMode(m)
  }
  const order = () =>
    deps.snapshot.value ? creatureOrder(buildInitiative(deps.snapshot.value)) : []
  const inspectActive = () => {
    const s = deps.snapshot.value?.state
    const slot = s?.turn ? s.slots.find((x) => x.id === s.turn!.slotId) : undefined
    if (!slot) return
    if (slot.kind === 'participant' && slot.participantId)
      store.select({ kind: 'participant', id: slot.participantId })
    else if (slot.creatureIds[0]) store.select({ kind: 'creature', id: slot.creatureIds[0] })
  }
  return [
    { id: 'next-turn', key: 'n', description: 'Next turn', handler: deps.requestNext },
    {
      id: 'tab-stats',
      key: 's',
      description: 'Stats tab',
      handler: () => {
        store.overridesOpen = false
        store.tab = 'stats'
      },
    },
    {
      id: 'tab-damage',
      key: 'd',
      description: 'Damage tab',
      handler: () => {
        store.overridesOpen = false
        store.tab = 'damage'
      },
    },
    { id: 'mode-offense', key: '1', description: 'Offense view', handler: mode('offense') },
    { id: 'mode-defense', key: '2', description: 'Defense view', handler: mode('defense') },
    { id: 'mode-full', key: '3', description: 'Full stat block', handler: mode('full') },
    {
      id: 'inspect-next',
      key: 'j',
      description: 'Inspect next creature',
      handler: () => store.step(order(), 1),
    },
    {
      id: 'inspect-prev',
      key: 'k',
      description: 'Inspect previous creature',
      handler: () => store.step(order(), -1),
    },
    {
      id: 'inspect-active',
      key: 'a',
      description: 'Inspect the active turn',
      handler: inspectActive,
    },
    {
      id: 'overrides',
      key: 'o',
      description: 'Open or close Overrides',
      handler: () => (store.overridesOpen = !store.overridesOpen),
    },
    { id: 'pause', key: 'p', description: 'Pause or resume', handler: deps.togglePause },
    {
      id: 'help',
      key: '?',
      description: 'Keyboard shortcuts',
      handler: () => (store.helpOpen = true),
    },
  ]
}

export function useConsoleShortcuts(deps: Parameters<typeof consoleShortcuts>[0]) {
  const list = computed(() => consoleShortcuts(deps))
  useShortcuts(list)
  return list
}
