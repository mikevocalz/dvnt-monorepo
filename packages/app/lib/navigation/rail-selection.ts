/**
 * Navigator actions that select a tab from outside the tab bar.
 *
 * `router.navigate("/events")` from a rail would resolve the href from the
 * root and can rebuild the tab's nested screens. Targeting the existing tab
 * navigator by key with JUMP_TO only moves focus, so each tab keeps its
 * history and scroll position — what the native tab bar does on a tap.
 */
interface RailTree {
  readonly key?: string;
  readonly index?: number;
  readonly routes: readonly {
    readonly name: string;
    readonly state?: RailTree;
  }[];
}

export type RailAction =
  | { type: "POP"; target: string; payload: { count: number } }
  | { type: "JUMP_TO"; target: string; payload: { name: string } };

/**
 * The actions that bring tab `name` to the front: pop whatever was pushed
 * over the tabs, then jump. Empty when it is already in front. `undefined`
 * when there is no mounted `(tabs)` navigator to target, so the caller can
 * fall back to an href.
 */
export function railSelection(
  tree: RailTree,
  name: string,
): RailAction[] | undefined {
  const index = tree.index ?? tree.routes.length - 1;
  const active = tree.routes.slice(0, index + 1);
  const tabsIndex = active.map((route) => route.name).lastIndexOf("(tabs)");
  if (tabsIndex === -1) {
    const child = active[index]?.state;
    return child ? railSelection(child, name) : undefined;
  }
  const tabs = active[tabsIndex]?.state;
  if (!tree.key || !tabs?.key) return undefined;
  const actions: RailAction[] = [];
  if (tabsIndex < index) {
    actions.push({
      type: "POP",
      target: tree.key,
      payload: { count: index - tabsIndex },
    });
  }
  if (tabs.routes[tabs.index ?? 0]?.name !== name) {
    actions.push({ type: "JUMP_TO", target: tabs.key, payload: { name } });
  }
  return actions;
}
