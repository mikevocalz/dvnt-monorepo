/**
 * Host-only panel on the event's Lynk card: who is in the waiting room, and
 * a bounded waiting roster. Admission remains server-authoritative.
 *
 * The card's one primary action starts the room (event-lynk-room), so this
 * panel has no Start of its own. The card hides it once the room is live.
 */
import React, { memo } from "react";
import { View, Text, ScrollView } from "react-native";
import { eventLynkWaitingLabel } from "./event-lynk-card-model";
import type { EventLynkWaiter } from "@dvnt/app/lib/api/event-lynk";
import { waitingSinceLabel } from "@dvnt/app/lib/events/event-lynk";

const AVATAR = 32;
/** About four rows; the list scrolls past that instead of growing the card. */
const LIST_MAX_HEIGHT = 196;

const WaiterRow = memo(function WaiterRow({ waiter }: { waiter: EventLynkWaiter }) {
  const name = "Member waiting";
  return (
    <View className="flex-row items-center gap-3 py-1.5">
      <View accessible={false} className="bg-secondary items-center justify-center" style={{ width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2 }}>
        <Text className="text-xs text-muted-foreground">•</Text>
      </View>
      <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
        {name}
      </Text>
      <Text className="text-xs text-muted-foreground">
        {waitingSinceLabel(waiter.joinedAt)}
      </Text>
    </View>
  );
});

export function EventLynkHostPanel({ waiting, count }: { waiting: EventLynkWaiter[]; count: number }) {
  return (
    <View className="border-t border-border px-5 py-4" testID="event-lynk-host-panel">
      <Text className="text-sm font-semibold text-foreground" accessibilityLiveRegion="polite">
        {eventLynkWaitingLabel(count)}
      </Text>
      <Text className="mt-1 text-xs text-muted-foreground">
        Host-only waiting count. Identities stay private.
      </Text>
      {waiting.length > 0 ? (
        <ScrollView nestedScrollEnabled style={{ maxHeight: LIST_MAX_HEIGHT, marginTop: 12 }} accessibilityLabel="People waiting for this event Lynk">
          {waiting.map(waiter => <WaiterRow key={waiter.userId} waiter={waiter} />)}
        </ScrollView>
      ) : <Text className="mt-4 text-sm leading-5 text-muted-foreground">You can start when you’re ready. Eligible guests will arrive here before the room opens.</Text>}
    </View>
  );
}
