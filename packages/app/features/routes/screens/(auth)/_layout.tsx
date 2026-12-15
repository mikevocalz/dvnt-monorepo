"use client";

import { Stack } from "expo-router";

export default function AuthLayout() {
  return (
    <Stack
      // Nested navigators do NOT inherit the root Stack's contentStyle.
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#000" } }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="reset-password" />
      <Stack.Screen name="verify-email" />
    </Stack>
  );
}
