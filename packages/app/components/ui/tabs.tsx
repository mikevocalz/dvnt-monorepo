import * as React from 'react'
import { Pressable, View } from 'react-native'
import { TabBar, type TabBarTab } from '@nyc-tron/ui/components/TabBar'
import { useLocalStore } from '@nyc-tron/ui/components/useLocalStore'

import { cn } from '@dvnt/app/lib/cn'

import { resolveTabValue, tabBarTabs, triggerLabel, type TriggerSpec } from './tabs-model'

type Ctx = { value: string; setValue: (v: string) => void }
const TabsContext = React.createContext<Ctx | null>(null)

interface TabsProps {
  defaultValue?: string
  value?: string
  onValueChange?: (value: string) => void
  children: React.ReactNode
  className?: string
}

/**
 * DVNT's compound Tabs. The selection model and the four exported names are
 * unchanged.
 *
 * A TabsList whose triggers all have a text label (the `label` prop, or
 * text-only children) renders NYC-Tron UI's TabBar. Triggers with element
 * children keep DVNT's own trigger, drawn on the same tokens with the tab
 * role and selected state: Tron's tab takes a string label and one icon, not
 * arbitrary children. See ./tabs-model.
 */
export function Tabs({ defaultValue, value: controlledValue, onValueChange, children, className }: TabsProps) {
  // Uncontrolled selection is this instance's own state.
  const [internalValue, internalStore] = useLocalStore(() => defaultValue || '')
  const value = resolveTabValue(controlledValue, internalValue)

  const setValue = (v: string) => {
    if (controlledValue === undefined) internalStore.set(v)
    onValueChange?.(v)
  }

  return (
    <TabsContext.Provider value={{ value, setValue }}>
      <View className={cn('flex-1', className)}>{children}</View>
    </TabsContext.Provider>
  )
}

interface TabsTriggerProps {
  value: string
  children?: React.ReactNode
  /** Text label. With one on every trigger, the list renders Tron's TabBar. */
  label?: string
  /** Icon for the Tron tab; ignored by the element-children trigger. */
  icon?: TabBarTab['icon']
  className?: string
  disabled?: boolean
}

function isTrigger(node: React.ReactNode): node is React.ReactElement<TabsTriggerProps> {
  return React.isValidElement(node) && node.type === TabsTrigger
}

export function TabsList({ children, className }: { children: React.ReactNode; className?: string }) {
  const ctx = React.useContext(TabsContext)!
  const nodes = React.Children.toArray(children)
  const triggers = nodes.filter(isTrigger)

  const specs: TriggerSpec[] | null =
    triggers.length === nodes.length
      ? triggers.map((trigger) => ({
          value: trigger.props.value,
          label: triggerLabel(trigger.props.label, trigger.props.children),
          disabled: Boolean(trigger.props.disabled),
        }))
      : null
  const tabs = specs ? tabBarTabs(specs, ctx.value) : null

  if (tabs) {
    return (
      <TabBar
        density="compact"
        aria-label="Tabs"
        style={{ zIndex: 10 }}
        className={cn('rounded-control bg-surface-sunken p-1', className)}
        tabClassName="flex-1"
        tabs={tabs.map((tab, index) => ({
          ...tab,
          icon: triggers[index].props.icon,
          onPress: () => ctx.setValue(tab.key),
        }))}
      />
    )
  }

  return (
    <View role="tablist" style={{ zIndex: 10 }} className={cn('flex-row rounded-control bg-surface-sunken p-1', className)}>
      {children}
    </View>
  )
}

export function TabsTrigger({ value, children, className, disabled }: TabsTriggerProps) {
  const ctx = React.useContext(TabsContext)!
  const active = ctx.value === value

  return (
    <Pressable
      role="tab"
      onPress={() => ctx.setValue(value)}
      disabled={disabled}
      accessibilityState={{ selected: active, disabled: Boolean(disabled) }}
      className={cn(
        // px, not `min-h-11`: NativeWind's rem is 14 on native, which makes that 38.5pt.
        'min-h-[44px] flex-1 flex-row items-center justify-center gap-1 rounded-control py-2 active:opacity-70 focus-visible:ring-2 focus-visible:ring-focus',
        active ? 'bg-primary' : 'bg-transparent',
        disabled && 'opacity-50',
        className,
      )}
    >
      {children}
    </Pressable>
  )
}

export function TabsContent({ value, children, className }: { value: string; children: React.ReactNode; className?: string }) {
  const ctx = React.useContext(TabsContext)!
  if (ctx.value !== value) return null
  return <View className={cn('flex-1', className)}>{children}</View>
}
