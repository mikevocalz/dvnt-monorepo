import { useLocalSearchParams } from "expo-router";
import { View, Text, StyleSheet } from "react-native";
import { Search } from "lucide-react-native";
import { PublicLockedScreen } from "@dvnt/app/components/access/PublicLockedScreen";
import { color } from "@dvnt/app/lib/theme";
import { Main } from "@dvnt/app/components/ui/html";

export default function PublicSearchScreen() {
  const { query } = useLocalSearchParams<{ query?: string }>();

  return (
    <Main style={styles.container}>
      <View style={styles.header}>
        <View style={styles.iconWrap}>
          <Search size={22} color={color.text} />
        </View>
        <Text style={styles.title}>Search preview</Text>
        <Text style={styles.description}>
          {typeof query === "string" && query.length > 0
            ? `Search for ${query} unlocks after signup.`
            : "Search stays protected until you create an account."}
        </Text>
      </View>

      <PublicLockedScreen reason="search" />
    </Main>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 8,
    gap: 8,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.surface2,
    borderWidth: 1,
    borderColor: color.hairline,
  },
  title: {
    color: color.text,
    fontSize: 22,
    fontWeight: "800",
  },
  description: {
    color: "rgba(228,228,231,0.72)",
    fontSize: 14,
    lineHeight: 20,
  },
});
