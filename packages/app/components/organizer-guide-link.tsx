import { Alert, Pressable, Text } from "react-native";
import { openBrowserAsync } from "expo-web-browser";

export function OrganizerGuideLink() {
  async function openGuide() {
    try {
      await openBrowserAsync("https://dvntapp.live/organizer-guide/index.html");
    } catch {
      Alert.alert("Couldn’t open the organizer guide", "Check your connection and try again.");
    }
  }

  return (
    <Pressable accessibilityRole="link" className="min-h-11 justify-center px-2" onPress={openGuide}>
      <Text className="text-sm font-semibold text-primary">Organizer guide</Text>
    </Pressable>
  );
}
