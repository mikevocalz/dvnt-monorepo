/**
 * Footer — semantic landmark with store marks, wordmark, and a labelled nav.
 * Real anchors (@expo/html-elements A) on web; accessible on native.
 */
import { StyleSheet, Text, View } from "react-native";
import { A, Footer as FooterTag, Nav } from "@dvnt/app/components/ui/html";
import Logo from "@dvnt/app/components/logo";
import { LANDING_COLORS } from "../theme";

const LINKS = [
  { label: "Pricing", href: "/pricing" },
  { label: "Privacy", href: "/privacy" },
  { label: "FAQ", href: "/faq" },
  { label: "Login", href: "/auth/login" },
];

/**
 * A store mark, not a control. There is no App Store or Google Play listing
 * URL anywhere in this repo to link it to, and it looks exactly like a
 * button — so a screen reader would announce "Download on the App Store" and
 * then find nothing to activate. Hidden from assistive tech until there is a
 * real destination; make it an `<A href>` then, and drop the hiding.
 */
function StoreBadge({ store }: { store: "App Store" | "Google Play" }) {
  return (
    <View
      style={styles.badge}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={styles.badgeKicker}>
        {store === "App Store" ? "Download on the" : "Get it on"}
      </Text>
      <Text style={styles.badgeName}>{store}</Text>
    </View>
  );
}

export function Footer() {
  return (
    <FooterTag nativeID="download" style={styles.footer}>
      <View style={styles.top}>
        <View style={styles.brandCol}>
          <Logo width={120} height={47} />
          <Text style={styles.tagline}>
            connect. gather. move.
          </Text>
        </View>

        <View style={styles.badges}>
          <StoreBadge store="App Store" />
          <StoreBadge store="Google Play" />
        </View>
      </View>

      <View style={styles.divider} />

      <View style={styles.bottom}>
        <Text style={styles.copy}>
          © 2026 DVNT. Move culture on your own terms.
        </Text>
        <Nav style={styles.nav} aria-label="Footer">
          {LINKS.map((l) => (
            <A key={l.label} href={l.href} style={styles.link}>
              <Text style={styles.linkText}>{l.label}</Text>
            </A>
          ))}
        </Nav>
      </View>
    </FooterTag>
  );
}

const styles = StyleSheet.create({
  footer: {
    backgroundColor: LANDING_COLORS.bgElevated,
    paddingHorizontal: 28,
    paddingVertical: 56,
    borderTopWidth: 1,
    borderTopColor: LANDING_COLORS.glassBorder,
  },
  top: {
    width: "100%",
    maxWidth: 1536,
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 28,
    justifyContent: "space-between",
    alignItems: "center",
  },
  brandCol: { gap: 12 },
  tagline: {
    color: LANDING_COLORS.textSecondary,
    fontSize: 16,
    fontWeight: "600",
  },
  badges: { flexDirection: "row", gap: 14, flexWrap: "wrap" },
  badge: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: LANDING_COLORS.glassBorderStrong,
    backgroundColor: "rgba(255,255,255,0.04)",
    minWidth: 150,
  },
  badgeKicker: { color: LANDING_COLORS.textMuted, fontSize: 11 },
  badgeName: { color: LANDING_COLORS.text, fontSize: 18, fontWeight: "800" },
  divider: {
    height: 1,
    backgroundColor: LANDING_COLORS.glassBorder,
    marginVertical: 28,
    width: "100%",
    maxWidth: 1536,
    alignSelf: "center",
  },
  bottom: {
    width: "100%",
    maxWidth: 1536,
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    justifyContent: "space-between",
    alignItems: "center",
  },
  copy: { color: LANDING_COLORS.textMuted, fontSize: 14 },
  nav: { flexDirection: "row", gap: 22, flexWrap: "wrap" },
  link: { paddingVertical: 4 },
  linkText: {
    color: LANDING_COLORS.textSecondary,
    fontSize: 14,
    fontWeight: "600",
  },
});
