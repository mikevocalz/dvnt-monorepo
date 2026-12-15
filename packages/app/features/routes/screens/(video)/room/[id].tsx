import { useEffect } from "react";
import { ActivityIndicator, Text } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { color } from "@dvnt/app/lib/theme/tokens";
import { Main } from "@dvnt/app/components/ui/html";

export default function VideoRoomRedirectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  useEffect(() => {
    if (!id) return;
    router.replace({
      pathname: "/(protected)/sneaky-lynk/room/[id]",
      params: { id },
    } as any);
  }, [id]);

  return (
    <Main className="flex-1 bg-background items-center justify-center px-6">
      <ActivityIndicator size="large" color={color.signal} />
      <Text className="text-muted-foreground mt-4 text-center">
        Opening Lynk
      </Text>
    </Main>
  );
}
