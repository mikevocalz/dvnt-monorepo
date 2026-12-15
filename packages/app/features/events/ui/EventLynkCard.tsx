import React from "react";
import { View, Text, Pressable, ActivityIndicator } from "react-native";
import { CalendarClock, CalendarPlus, Radio, ShieldCheck, Ticket } from "lucide-react-native";
import { useMinuteClock } from "../../../lib/hooks/use-minute-clock";
import { EventLynkHostPanel } from "./EventLynkHostPanel";
import { eventLynkCardModel, type EventLynkCardProps } from "./event-lynk-card-model";

export function EventLynkCard(props: EventLynkCardProps) {
  const m = eventLynkCardModel(props, useMinuteClock());
  const buy = m.actionKind === "buy";
  const signIn = m.actionKind === "sign_in";
  const primaryAction = buy ? props.onBuy : signIn ? props.onSignIn ?? props.onOpen : m.actionKind === "retry" ? props.onRetry : props.onOpen;
  const busy = props.isOpening || m.loading;
  return <View className="mx-4 mb-4 overflow-hidden rounded-2xl border border-primary/25 bg-card" testID="event-lynk-card">
    <View className="p-5">
      <View className="flex-row flex-wrap items-center justify-between gap-3">
        <View className="flex-row items-center gap-2"><Radio size={16} color="#A86BE0" /><Text className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Event Lynk</Text></View>
        <View className={m.liveBadge ? "rounded-full bg-emerald-500/15 px-3 py-1" : "rounded-full bg-secondary px-3 py-1"}><Text accessibilityLiveRegion="polite" className={m.liveBadge ? "text-xs font-medium text-emerald-400" : "text-xs font-medium text-muted-foreground"}>{m.badge}</Text></View>
      </View>
      <Text accessibilityRole="header" className="mt-5 text-xl font-semibold text-foreground">{m.title}</Text>
      {m.when ? <View className="mt-2 flex-row items-start gap-2" testID="event-lynk-when"><CalendarClock size={16} color="#e4e4e7" /><Text className="flex-1 text-sm font-medium text-foreground">{m.when}</Text></View> : null}
      {m.offer ? <View className="mt-2 flex-row items-start gap-2" testID="event-lynk-offer"><Ticket size={16} color="#e4e4e7" /><Text className="flex-1 text-sm font-semibold text-foreground">{m.offer}</Text></View> : null}
      <Text className="mt-2 text-sm leading-5 text-muted-foreground">{m.description}</Text>
      {m.action ? <Pressable accessibilityRole="button" accessibilityLabel={m.action} accessibilityState={{ busy, disabled: m.disabled }} disabled={m.disabled} onPress={primaryAction} testID={buy ? "event-lynk-buy" : signIn ? "event-lynk-sign-in" : "event-lynk-open"} style={{ minHeight: 48, opacity: m.disabled ? 0.6 : 1 }} className="mt-5 flex-row items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 active:opacity-80">
        {busy ? <ActivityIndicator size="small" color="#fff" /> : null}<Text className="text-sm font-semibold text-primary-foreground">{m.action}</Text>
      </Pressable> : null}
      {m.calendar && props.onAddToCalendar ? <Pressable accessibilityRole="button" accessibilityLabel="Add to calendar" accessibilityHint="Adds the start time to your calendar" onPress={props.onAddToCalendar} testID="event-lynk-calendar" style={{ minHeight: 44 }} className="mt-2 flex-row items-center gap-2 self-start active:opacity-70">
        <CalendarPlus size={16} color="#A86BE0" /><Text className="text-sm font-semibold text-primary">Add to calendar</Text>
      </Pressable> : null}
      {m.secondaryAction ? <Pressable accessibilityRole="button" accessibilityLabel={m.secondaryAction} onPress={props.onOpen} testID="event-lynk-sign-in" style={{ minHeight: 44, justifyContent: "center" }} className="mt-2"><Text className="text-sm font-semibold text-primary">{m.secondaryAction}</Text></Pressable> : null}
      {m.showGuidance && m.guidance ? <View className="mt-3 flex-row items-start gap-2"><ShieldCheck size={14} color="#a1a1aa" /><Text className="flex-1 text-xs leading-5 text-muted-foreground">{m.guidance}</Text></View> : null}
      {m.error ? <View className="mt-4 rounded-xl border border-border bg-secondary p-3"><Text accessibilityRole="alert" className="text-sm leading-5 text-foreground">Waiting room unavailable. Your guest list hasn’t been refreshed.</Text><Pressable accessibilityRole="button" accessibilityLabel="Retry waiting room" onPress={props.onRetry} style={{ minHeight: 44, justifyContent: "center" }}><Text className="text-sm font-semibold text-primary">Retry waiting room</Text></Pressable></View> : null}
    </View>
    {m.showRoster && props.view ? <EventLynkHostPanel waiting={props.view.waiting} count={props.view.count} /> : null}
  </View>;
}
