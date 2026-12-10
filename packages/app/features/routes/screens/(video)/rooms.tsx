import { useEffect } from "react";
import { ActivityIndicator, Text } from "react-native";
import { router } from "expo-router";
import { getLynkDisplayName } from "@dvnt/app/lib/branding/lynk-branding";
import { color } from "@dvnt/app/lib/theme/tokens";
import { Main } from "@dvnt/app/components/ui/html";

export default function VideoRoomsRedirectScreen() {
  useEffect(() => {
    router.replace({
      pathname: "/(protected)/messages",
      params: { tab: "lynk" },
    } as any);
  }, []);

  return (
    <Main className="flex-1 bg-background items-center justify-center px-6">
      <ActivityIndicator size="large" color={color.signal} />
      <Text className="text-muted-foreground mt-4 text-center">
        Redirecting to {getLynkDisplayName()}
      </Text>
    </Main>
  );
}
