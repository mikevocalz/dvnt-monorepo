/**
 * Rules for DVNT's Tabs on NYC-Tron UI's TabBar. Pure, so they are tested
 * without React Native.
 */

export interface TriggerSpec {
  value: string;
  /** Text label: the `label` prop, or text-only children. */
  label: string | null;
  disabled: boolean;
}

export interface TabBarTabSpec {
  key: string;
  label: string;
  active: boolean;
  disabled: boolean;
}

/** The selected value: the controlled one when given, else the tabs' own. */
export function resolveTabValue(controlled: string | undefined, internal: string): string {
  return controlled !== undefined ? controlled : internal;
}

/**
 * Tron TabBar data for a list of triggers, or `null` when the TabBar cannot
 * draw them. Tron's tab takes a string label (also its accessible name) and
 * an icon; a trigger whose children are arbitrary elements has no label to
 * give, so the whole list keeps DVNT's own triggers. A mixed bar (some Tron
 * tabs, some not) is never produced.
 */
export function tabBarTabs(
  triggers: readonly TriggerSpec[],
  activeValue: string,
): TabBarTabSpec[] | null {
  if (triggers.length === 0) return null;
  const tabs: TabBarTabSpec[] = [];
  for (const trigger of triggers) {
    if (trigger.label === null || trigger.label.trim() === "") return null;
    tabs.push({
      key: trigger.value,
      label: trigger.label,
      active: trigger.value === activeValue,
      disabled: trigger.disabled,
    });
  }
  return tabs;
}

/** Text-only children as a label; `null` for elements. */
export function triggerLabel(label: string | undefined, children: unknown): string | null {
  if (label !== undefined) return label;
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  return null;
}
