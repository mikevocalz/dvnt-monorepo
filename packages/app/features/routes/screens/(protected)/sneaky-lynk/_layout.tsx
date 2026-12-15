/**
 * Sneaky Lynk Layout
 *
 * No media provider here: the room screen mounts its own
 * LynkConferenceProvider per entry, so screens with no media (create, billing)
 * hold no WebRTC context.
 */

import React from "react";
import { Stack } from "expo-router";

export default function SneakyLynkLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right",
        contentStyle: { backgroundColor: "#000" },
      }}
    >
      <Stack.Screen name="create" />
      <Stack.Screen name="billing" />
      <Stack.Screen
        name="room/[id]"
        options={{
          gestureEnabled: false,
          animation: "fade",
        }}
      />
    </Stack>
  );
}
