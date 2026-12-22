/* eslint-disable vue/one-component-per-file */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseDialog from './BaseDialog.vue'
import BaseDrawer from './BaseDrawer.vue'
import BaseInput from './BaseInput.vue'
import BaseTabs from './BaseTabs.vue'
import StatusBadge from './StatusBadge.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('BaseButton', () => {
  it('renders a real button with a type and the label', () => {
    const w = mount(BaseButton, { slots: { default: 'Save' } })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.text()).toContain('Save')
  })

  it('disables itself while loading and explains a disabled state to assistive tech', () => {
    const loading = mount(BaseButton, { props: { loading: true }, slots: { default: 'Save' } })
    expect(loading.attributes('disabled')).toBeDefined()
    expect(loading.attributes('aria-busy')).toBe('true')
    const off = mount(BaseButton, {
      props: { disabled: true, disabledReason: 'You are offline' },
      slots: { default: 'Next turn' },
    })
    expect(off.attributes('disabled')).toBeDefined()
    expect(off.text()).toContain('You are offline')
  })

  it('does not emit click when disabled', async () => {
    const w = mount(BaseButton, { props: { disabled: true } })
    await w.trigger('click')
    expect(w.emitted('click')).toBeUndefined()
  })
})

describe('BaseInput', () => {
  it('associates its label, hint and error with the control', () => {
    const w = mount(BaseInput, {
      props: { label: 'Initiative', modelValue: '', hint: 'Physical total', error: 'Required' },
    })
    const input = w.get('input')
    const label = w.get('label')
    expect(label.attributes('for')).toBe(input.attributes('id'))
    expect(input.attributes('aria-invalid')).toBe('true')
    const described = input.attributes('aria-describedby')!.split(' ')
    expect(described).toHaveLength(2)
    expect(w.get('[role="alert"]').text()).toBe('Required')
  })

  it('emits v-model updates', async () => {
    const w = mount(BaseInput, { props: { label: 'Name', modelValue: '' } })
    await w.get('input').setValue('Lorem')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['Lorem'])
  })
})

describe('StatusBadge', () => {
  it.each([
    'current',
    'next',
    'pending',
    'available',
    'used',
    'defeated',
    'hidden',
    'attention',
    'critical',
  ] as const)('%s shows text and an icon, never colour alone', (status) => {
    const w = mount(StatusBadge, { props: { status } })
    expect(w.text().length).toBeGreaterThan(2)
    expect(w.find('svg').exists()).toBe(true)
    expect(w.find('svg').attributes('aria-hidden')).toBe('true')
  })
})

describe('BaseCard', () => {
  it('renders header, body and footer slots', () => {
    const w = mount(BaseCard, { slots: { header: 'Head', default: 'Body', footer: 'Foot' } })
    expect(w.text()).toContain('Head')
    expect(w.text()).toContain('Body')
    expect(w.text()).toContain('Foot')
  })
})

describe('BaseTabs', () => {
  it('shows the active tab panel, switches on click and announces badges in text', async () => {
    const Host = defineComponent({
      components: { BaseTabs },
      setup() {
        const tab = ref('stats')
        return { tab }
      },
      template: `
        <BaseTabs v-model="tab" label="Creature" :items="[{value:'stats',label:'Stats'},{value:'damage',label:'Damage',badge:2}]">
          <template #stats>Stats panel</template>
          <template #damage>Damage panel</template>
        </BaseTabs>`,
    })
    const w = mount(Host, { attachTo: document.body })
    expect(w.text()).toContain('Stats panel')
    expect(w.text()).not.toContain('Damage panel')
    expect(w.text()).toContain('need attention')
    const triggers = w.findAll('[role="tab"]')
    expect(triggers).toHaveLength(2)
    await triggers[1]!.trigger('mousedown', { button: 0 })
    await triggers[1]!.trigger('focus')
    await nextTick()
    expect(w.text()).toContain('Damage panel')
    w.unmount()
  })
})

describe('BaseDialog', () => {
  it('renders an accessible titled dialog only when open, and closes via the close button', async () => {
    const open = ref(false)
    const Host = defineComponent({
      setup: () => () =>
        h(
          BaseDialog,
          {
            open: open.value,
            'onUpdate:open': (v: boolean) => (open.value = v),
            title: 'Confirm',
            description: 'Lorem ipsum',
          },
          { default: () => 'Body', actions: () => h('button', 'OK') },
        ),
    })
    const w = mount(Host, { attachTo: document.body })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    open.value = true
    await nextTick()
    await nextTick()
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.getAttribute('aria-labelledby')).toBeTruthy()
    expect(dialog!.textContent).toContain('Confirm')
    expect(dialog!.textContent).toContain('OK')
    ;(document.body.querySelector('[aria-label="Close"]') as HTMLElement).click()
    await nextTick()
    await nextTick()
    expect(open.value).toBe(false)
    w.unmount()
  })
})

describe('BaseDrawer', () => {
  it('opens as a dialog on the requested side with a labelled close control', async () => {
    const open = ref(true)
    const Host = defineComponent({
      setup: () => () =>
        h(
          BaseDrawer,
          {
            open: open.value,
            'onUpdate:open': (v: boolean) => (open.value = v),
            title: 'Menu',
            side: 'left',
          },
          { default: () => 'Items' },
        ),
    })
    const w = mount(Host, { attachTo: document.body })
    await nextTick()
    await nextTick()
    const drawer = document.body.querySelector('[role="dialog"]')
    expect(drawer).not.toBeNull()
    expect(drawer!.className).toContain('left-0')
    expect(document.body.querySelector('[aria-label="Close menu"]')).not.toBeNull()
    w.unmount()
  })
})
