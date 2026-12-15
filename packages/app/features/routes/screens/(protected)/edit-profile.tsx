import { SafeAreaView } from "@dvnt/app/components/ui/html";
import {
  View,
  Text,
  TextInput,
  Pressable,
  type LayoutChangeEvent,
  Platform,
} from "react-native";
import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

import { useRouter, useLocalSearchParams } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { useNavigation } from "expo-router";
import {
  Camera,
  ChevronRight,
  Link as LinkIcon,
  Plus,
  Trash2,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import { useProfileStore } from "@dvnt/app/lib/stores/profile-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useMediaUpload } from "@dvnt/app/lib/hooks/use-media-upload";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { editProfileStore } from "../../stores/edit-profile-store";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import { appendCacheBuster } from "@dvnt/app/lib/media/resolveAvatarUrl";
import { useUpdateProfile } from "@dvnt/app/lib/hooks/use-profile";
import { fetchNewMemberProgress } from "@dvnt/app/lib/profile/new-member-progress";
import { supabase } from "@dvnt/app/lib/supabase/client";
import {
  fetchOwnIdentity,
  identityPatch,
} from "@dvnt/app/lib/profile/own-identity";
import {
  IDENTITY_OPTIONS,
  AUDIENCE_OPTIONS,
  PRONOUN_OPTIONS,
} from "@dvnt/app/lib/constants/identity";
import { color, semantic } from "@dvnt/app/lib/theme";

// Tron's native Spinner pins itself to the start of its parent; these are the
// layout defaults of the ActivityIndicator it replaces.
const SPINNER_AS_INDICATOR = {
  alignSelf: "auto",
  alignItems: "center",
  justifyContent: "center",
} as const;

const GENDER_OPTIONS = [
  "Male",
  "Female",
  "Trans Male",
  "Trans Female",
  "Non-binary",
  "Prefer not to say",
  "Custom",
];

function sanitizeLinks(value: unknown[]): string[] {
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 4);
}

function normalizeLinks(value: unknown): string[] {
  if (Array.isArray(value)) {
    return sanitizeLinks(value);
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return sanitizeLinks(parsed);
      }
    } catch {
      return [trimmed];
    }
  }

  return [];
}

function EditProfileScreenContent() {
  const router = useRouter();
  const navigation = useNavigation();
  const { colors } = useColorScheme();
  const user = useAuthStore((state) => state.user);
  const showToast = useUIStore((s) => s.showToast);
  const updateProfile = useUpdateProfile();
  const ui = editProfileStore.useCreate(() => ({
    links: normalizeLinks((user as any)?.links),
  }));
  const isSaving = useStore(ui, (s) => s.isSaving);
  const newAvatarUri = useStore(ui, (s) => s.newAvatarUri);
  const requiredPhoto = useStore(ui, (s) => s.requiredPhoto);
  const username = useStore(ui, (s) => s.username);
  const usernameError = useStore(ui, (s) => s.usernameError);
  const pronouns = useStore(ui, (s) => s.pronouns);
  const gender = useStore(ui, (s) => s.gender);
  const links = useStore(ui, (s) => s.links);
  const newLink = useStore(ui, (s) => s.newLink);
  const showPronouns = useStore(ui, (s) => s.showPronouns);
  const showGender = useStore(ui, (s) => s.showGender);
  const sexuality = useStore(ui, (s) => s.sexuality);
  const eventAudience = useStore(ui, (s) => s.eventAudience);
  const identityLoad = useStore(ui, (s) => s.identityLoad);
  const {
    setIsSaving,
    setNewAvatarUri,
    setRequiredPhoto,
    setUsername,
    setUsernameError,
    setPronouns,
    setGender,
    setLinks,
    setNewLink,
    setShowPronouns,
    setShowGender,
    setSexuality,
    setEventAudience,
    setIdentityLoad,
  } = ui.getState();
  useEffect(() => {
    let active = true;
    void fetchNewMemberProgress().then((p) => {
      if (active) setRequiredPhoto(p.step === "photo");
    }).catch(() => {});
    return () => { active = false; };
  }, [user?.id]);
  const { uploadSingle, isUploading, progress } = useMediaUpload({
    folder: "avatars",
    userId: user?.id,
  });
  const {
    editName,
    editBio,
    editWebsite,
    editLocation,
    setEditName,
    setEditBio,
    setEditWebsite,
    setEditLocation,
  } = useProfileStore();

  // Identity + event audience. These are 30% of the profile-completion score
  // (weights 20 + 10) and, until now, existed ONLY on edit-profile.web and the
  // native welcome flow — so on mobile the two checklist rows that ask for them
  // pointed at this screen, where the fields did not exist. They could never be
  // completed, the ring could never reach 100%, and the card never hid.
  //
  // gender/sexuality/eventAudience are read from the member's own row. Until
  // that read succeeds the fields cannot be edited and the save leaves them
  // out: the auth store can lack them, and hydrating blanks from it used to
  // write blanks over the stored values.
  const identityReady = identityLoad.status === "ready";
  const loadIdentity = async (userId: string) => {
    setIdentityLoad({ status: "loading" });
    const result = await fetchOwnIdentity(supabase, userId);
    if (!result.ok) {
      setIdentityLoad({ status: "error" });
      return;
    }
    setGender(result.identity.gender);
    setSexuality(result.identity.sexuality);
    setEventAudience(result.identity.eventAudience);
    setIdentityLoad({ status: "ready", baseline: result.identity });
  };
  useEffect(() => {
    if (user?.id) void loadIdentity(user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // ?focus=<completion item key> — sent by the profile-completion card so a row
  // lands on the field it asked for instead of dumping you at the top of a long
  // form. Sections report their y via onLayout; we scroll once, after mount.
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const scrollRef = useRef<any>(null);
  const sectionY = useRef<Record<string, number>>({});
  const didFocus = useRef(false);

  const rememberSection = (key: string) => (e: LayoutChangeEvent) => {
    sectionY.current[key] = e.nativeEvent.layout.y;
  };

  useEffect(() => {
    if (!focus || didFocus.current) return;
    const y = sectionY.current[focus];
    if (y === undefined) return;
    didFocus.current = true;
    // Small delay so the layout pass has settled before we scroll.
    const t = setTimeout(
      () => scrollRef.current?.scrollTo?.({ y: Math.max(y - 12, 0), animated: true }),
      120,
    );
    return () => clearTimeout(t);
  }, [focus, sexuality, eventAudience, links, editLocation]);

  const validateUsername = (value: string): string => {
    if (!value.trim()) return "Username is required";
    if (value.length < 3) return "Must be at least 3 characters";
    if (value.length > 30) return "Must be 30 characters or less";
    if (!/^[a-zA-Z0-9_]+$/.test(value)) {
      return "Only letters, numbers, and underscores";
    }
    return "";
  };

  const handleUsernameChange = (value: string) => {
    const cleaned = value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    setUsername(cleaned);
    setUsernameError(validateUsername(cleaned));
  };

  const handlePickAvatar = async () => {
    try {
      const { status } =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        showToast(
          "error",
          "Permission Required",
          "Please grant media library access to change your photo.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setNewAvatarUri(result.assets[0].uri);
      }
    } catch (error) {
      console.error("[EditProfile] Pick avatar error:", error);
      showToast("error", "Error", "Failed to pick image. Please try again.");
    }
  };

  const addLink = () => {
    const trimmed = newLink.trim();
    if (!trimmed) return;
    if (links.length >= 4) {
      showToast("warning", "Limit", "You can add up to 4 links");
      return;
    }
    setLinks((prev) => [...prev, trimmed]);
    setNewLink("");
  };

  const removeLink = (index: number) => {
    setLinks((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    if (!user) {
      showToast("error", "Error", "User not found");
      return;
    }

    setIsSaving(true);

    try {
      let avatarUrl = user.avatar;

      if (newAvatarUri) {
        // A failed photo stops the save and keeps the screen open with the
        // picked photo, so the member sees the real reason and can retry.
        const uploadResult = await uploadSingle(newAvatarUri);
        if (!uploadResult.success || !uploadResult.url) {
          console.error("[EditProfile] Avatar upload failed:", uploadResult.error);
          showToast(
            "error",
            "Photo not saved",
            uploadResult.error || "The photo upload failed. Please try again.",
          );
          setIsSaving(false);
          return;
        }
        avatarUrl = appendCacheBuster(uploadResult.url) || uploadResult.url;
      }

      const trimmedUsername = username.trim().toLowerCase();
      const usernameErr = validateUsername(trimmedUsername);
      if (usernameErr) {
        setUsernameError(usernameErr);
        setIsSaving(false);
        return;
      }

      const nextPronouns = pronouns.trim();
      const nextGender = gender.trim();
      const allLinks = Array.from(
        new Set([
          ...(editWebsite.trim() ? [editWebsite.trim()] : []),
          ...normalizeLinks(links),
        ]),
      ).slice(0, 4);

      const updateData: {
        name?: string;
        bio?: string;
        website?: string;
        links?: string[];
        location?: string;
        avatar?: string;
        username?: string;
        pronouns?: string;
        gender?: string | null;
        sexuality?: string[] | null;
        eventAudience?: string | null;
      } = {
        name: editName.trim(),
        bio: editBio.trim(),
        website: editWebsite.trim(),
        links: allLinks,
        location: editLocation.trim(),
        pronouns: nextPronouns,
        // Only identity fields changed from a loaded baseline; none if the
        // prefill read failed.
        ...identityPatch(identityLoad, {
          gender: nextGender,
          sexuality,
          eventAudience,
        }),
        ...(avatarUrl ? { avatar: avatarUrl } : {}),
        ...(trimmedUsername !== (user.username || "").toLowerCase()
          ? { username: trimmedUsername }
          : {}),
      };

      // Never leave this screen until the avatar mutation actually finishes.
      // New members resume from the server-confirmed step across reinstall,
      // refresh and mobile/web transitions.
      await updateProfile.mutateAsync(updateData);
      showToast("success", "Saved", "Profile updated successfully");
      try {
        const progress = await fetchNewMemberProgress();
        if (progress.step === "photo") {
          showToast("warning", "Photo required", "Add and save a real profile photo to continue.");
          return;
        }
        if (progress.step === "first_post") {
          router.replace("/(protected)/(tabs)/create" as any);
          return;
        }
      } catch {
        showToast("warning", "Checking progress", "Your changes are saved. Try again to continue.");
        return;
      }
      navigation.goBack();
      return;
    } catch (error: any) {
      console.error("[EditProfile] Save error:", error);
      const errorMessage =
        error?.message || "Failed to save profile. Please try again.";
      showToast("error", "Error", errorMessage);
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (user) {
      setEditName(user.name || "");
      setEditBio(user.bio || "");
      setEditWebsite(user.website || "");
      setEditLocation(user.location || "");
      setUsername(user.username || "");
      setPronouns(typeof user.pronouns === "string" ? user.pronouns : "");
      setLinks(normalizeLinks((user as any)?.links));
      return;
    }

    setUsername("");
    setPronouns("");
    setGender("");
    setLinks([]);
    setSexuality([]);
    setEventAudience("");
  }, [user, setEditName, setEditBio, setEditWebsite, setEditLocation]);

  const rowStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  };

  const labelStyle = {
    fontSize: 15,
    color: colors.foreground,
    width: 100,
  };

  // Matches the inline eyebrow used by the Links / Location sections above.
  const sectionLabelStyle = {
    fontSize: 12,
    fontWeight: "600" as const,
    color: colors.mutedForeground,
    textTransform: "uppercase" as const,
    letterSpacing: 0.8,
    marginBottom: 4,
  };

  const inputStyle = {
    flex: 1,
    fontSize: 15,
    color: colors.foreground,
    textAlign: "right" as const,
    paddingVertical: 0,
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Pressable onPress={() => navigation.goBack()} hitSlop={12}>
          <Text style={{ fontSize: 16, color: colors.foreground }}>Cancel</Text>
        </Pressable>
        <Text
          style={{
            fontSize: 17,
            fontWeight: "600",
            color: colors.foreground,
          }}
        >
          Edit Profile
        </Text>
        <Pressable onPress={handleSave} disabled={isSaving} hitSlop={12}>
          <Text
            style={{
              fontSize: 16,
              fontWeight: "600",
              color: isSaving ? colors.mutedForeground : colors.primary,
            }}
          >
            {isSaving ? "Saving..." : "Done"}
          </Text>
        </Pressable>
      </View>

      {requiredPhoto && (
        <View style={{
          paddingHorizontal: 18, paddingVertical: 14, marginHorizontal: 16,
          marginTop: 10, borderRadius: 16, borderWidth: 1,
          borderColor: "rgba(255,91,252,0.45)", backgroundColor: "rgba(255,91,252,0.12)",
        }}>
          <Text style={{ color: color.magenta, fontSize: 11, letterSpacing: 2, fontWeight: "900" }}>
            DVNT · STEP 1 OF 2
          </Text>
          <Text style={{ color: color.text, fontSize: 17, fontWeight: "800", marginTop: 6 }}>
            First, upload your profile picture.
          </Text>
          <Text style={{ color: "rgba(255,255,255,0.72)", fontSize: 13, marginTop: 4 }}>
            Once the photo saves successfully, we'll take you straight to creating your first post.
          </Text>
        </View>
      )}
      <KeyboardAwareScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 60 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bottomOffset={100}
      >
        <View style={{ alignItems: "center", paddingVertical: 24 }}>
          <Pressable
            onPress={handlePickAvatar}
            style={{ position: "relative" }}
          >
            <Avatar
              uri={newAvatarUri || user?.avatar || ""}
              username={user?.username || "User"}
              size={96}
              variant="roundedSquare"
            />
            {isUploading ? (
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  borderRadius: 20,
                  backgroundColor: "rgba(0,0,0,0.5)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Spinner size={smallSpinnerSize(Platform.OS)} color={color.text} label="Uploading profile photo" style={SPINNER_AS_INDICATOR} />
                <Text style={{ color: color.text, fontSize: 11, marginTop: 4 }}>
                  {Math.round(progress)}%
                </Text>
              </View>
            ) : (
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  right: 0,
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: colors.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 3,
                  borderColor: colors.background,
                }}
              >
                <Camera size={14} color={color.text} />
              </View>
            )}
          </Pressable>
          <Pressable
            onPress={handlePickAvatar}
            disabled={isUploading}
            style={{ marginTop: 12 }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: colors.primary,
              }}
            >
              Change Photo
            </Text>
          </Pressable>
        </View>

        <View style={{ paddingHorizontal: 16 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: colors.mutedForeground,
              textTransform: "uppercase",
              letterSpacing: 0.8,
              marginBottom: 8,
            }}
          >
            About You
          </Text>
          <View
            style={{
              backgroundColor: colors.card,
              borderRadius: 16,
              paddingHorizontal: 16,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View style={rowStyle}>
              <Text style={labelStyle}>Name</Text>
              <TextInput
                value={editName}
                onChangeText={setEditName}
                placeholder="Your name"
                placeholderTextColor={colors.mutedForeground}
                style={inputStyle}
                maxLength={100}
              />
            </View>

            <View style={rowStyle}>
              <Text style={labelStyle}>Username</Text>
              <TextInput
                value={username}
                onChangeText={handleUsernameChange}
                placeholder="username"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
                style={inputStyle}
                maxLength={30}
              />
            </View>
            {usernameError ? (
              <Text
                style={{
                  fontSize: 12,
                  color: semantic.danger,
                  textAlign: "right",
                  paddingBottom: 8,
                }}
              >
                {usernameError}
              </Text>
            ) : null}

            <Pressable
              style={rowStyle}
              onPress={() => setShowPronouns(!showPronouns)}
            >
              <Text style={labelStyle}>Pronouns</Text>
              <View
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: 6,
                }}
              >
                <Text
                  style={{
                    fontSize: 15,
                    color: pronouns
                      ? colors.foreground
                      : colors.mutedForeground,
                  }}
                >
                  {pronouns || "Add pronouns"}
                </Text>
                <ChevronRight size={16} color={colors.mutedForeground} />
              </View>
            </Pressable>

            {showPronouns && (
              <View
                style={{
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  {PRONOUN_OPTIONS.map((option) => (
                    <Pressable
                      key={option}
                      onPress={() => {
                        setPronouns(option === pronouns ? "" : option);
                        setShowPronouns(false);
                      }}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                        borderRadius: 20,
                        backgroundColor:
                          pronouns === option ? colors.primary : colors.muted,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "500",
                          color:
                            pronouns === option ? color.text : colors.foreground,
                        }}
                      >
                        {option}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            <View style={{ ...rowStyle, alignItems: "flex-start" }}>
              <Text style={{ ...labelStyle, paddingTop: 2 }}>Bio</Text>
              <TextInput
                value={editBio}
                onChangeText={setEditBio}
                placeholder="Write something about yourself..."
                placeholderTextColor={colors.mutedForeground}
                multiline
                textAlignVertical="top"
                maxLength={150}
                style={{
                  ...inputStyle,
                  minHeight: 60,
                  textAlign: "right" as const,
                }}
              />
            </View>

            <Pressable
              style={{ ...rowStyle, borderBottomWidth: 0 }}
              disabled={!identityReady}
              onPress={() => setShowGender(!showGender)}
            >
              <Text style={labelStyle}>Gender</Text>
              <View
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: 6,
                }}
              >
                <Text
                  style={{
                    fontSize: 15,
                    color: gender ? colors.foreground : colors.mutedForeground,
                  }}
                >
                  {identityReady
                    ? gender || "Prefer not to say"
                    : identityLoad.status === "loading"
                      ? "Loading…"
                      : "Couldn't load"}
                </Text>
                <ChevronRight size={16} color={colors.mutedForeground} />
              </View>
            </Pressable>

            {showGender && identityReady && (
              <View style={{ paddingBottom: 12 }}>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  {GENDER_OPTIONS.map((option) => (
                    <Pressable
                      key={option}
                      onPress={() => {
                        setGender(option === gender ? "" : option);
                        if (option !== "Custom") setShowGender(false);
                      }}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                        borderRadius: 20,
                        backgroundColor:
                          gender === option ? colors.primary : colors.muted,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "500",
                          color: gender === option ? color.text : colors.foreground,
                        }}
                      >
                        {option}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
          </View>
        </View>

        <View style={{ paddingHorizontal: 16, marginTop: 24 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: colors.mutedForeground,
              textTransform: "uppercase",
              letterSpacing: 0.8,
              marginBottom: 8,
            }}
          >
            Links
          </Text>
          <View
            style={{
              backgroundColor: colors.card,
              borderRadius: 16,
              paddingHorizontal: 16,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View style={rowStyle}>
              <LinkIcon size={18} color={colors.mutedForeground} />
              <TextInput
                value={editWebsite}
                onChangeText={setEditWebsite}
                placeholder="Website"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                keyboardType="url"
                style={{ ...inputStyle, textAlign: "left", marginLeft: 12 }}
              />
            </View>

            {links.map((link, index) => (
              <View key={index} style={rowStyle}>
                <LinkIcon size={18} color={colors.mutedForeground} />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 15,
                    color: colors.foreground,
                    marginLeft: 12,
                  }}
                  numberOfLines={1}
                >
                  {link}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Remove link" onPress={() => removeLink(index)} hitSlop={12}>
                  <Trash2 size={18} color={semantic.danger} />
                </Pressable>
              </View>
            ))}

            {links.length < 4 && (
              <View style={{ ...rowStyle, borderBottomWidth: 0 }}>
                <Plus size={18} color={colors.primary} />
                <TextInput
                  value={newLink}
                  onChangeText={setNewLink}
                  placeholder="Add link"
                  placeholderTextColor={colors.mutedForeground}
                  autoCapitalize="none"
                  keyboardType="url"
                  returnKeyType="done"
                  onSubmitEditing={addLink}
                  style={{ ...inputStyle, textAlign: "left", marginLeft: 12 }}
                />
              </View>
            )}
          </View>
        </View>

        <View style={{ paddingHorizontal: 16, marginTop: 24 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: colors.mutedForeground,
              textTransform: "uppercase",
              letterSpacing: 0.8,
              marginBottom: 8,
            }}
          >
            Location
          </Text>
          <View
            style={{
              backgroundColor: colors.card,
              borderRadius: 16,
              paddingHorizontal: 16,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View style={{ ...rowStyle, borderBottomWidth: 0 }}>
              <TextInput
                value={editLocation}
                onChangeText={setEditLocation}
                placeholder="Add your city or location"
                placeholderTextColor={colors.mutedForeground}
                style={{
                  flex: 1,
                  fontSize: 15,
                  color: colors.foreground,
                  paddingVertical: 0,
                }}
                maxLength={100}
              />
            </View>
          </View>
        </View>

        {/* Identity + audience. Private filter data (users.sexuality text[] /
            users.event_audience) — never shown publicly, same as web. */}
        <View
          style={{ paddingHorizontal: 16, marginTop: 24 }}
          onLayout={rememberSection("identity")}
        >
          <Text style={sectionLabelStyle}>Who you are</Text>
          {!identityReady ? (
            identityLoad.status === "loading" ? (
              <Spinner size={smallSpinnerSize(Platform.OS)} color={colors.mutedForeground} label="Loading identity options" style={SPINNER_AS_INDICATOR} />
            ) : (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 14, color: colors.foreground }}>
                  Couldn&apos;t load your gender, identity and event preferences.
                  Saving now leaves them unchanged.
                </Text>
                <Pressable
                  onPress={() => user?.id && void loadIdentity(user.id)}
                  accessibilityRole="button"
                  style={{
                    alignSelf: "flex-start",
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 8,
                    backgroundColor: colors.muted,
                  }}
                >
                  <Text style={{ fontSize: 14, color: colors.foreground }}>
                    Try again
                  </Text>
                </Pressable>
              </View>
            )
          ) : (
          <>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              marginBottom: 8,
            }}
          >
            Private — used to tailor events and suggestions. Never shown on your
            profile. Pick any that apply.
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {IDENTITY_OPTIONS.map((option) => {
              const selected = sexuality.includes(option);
              return (
                <Pressable
                  key={option}
                  onPress={() =>
                    setSexuality((prev) =>
                      prev.includes(option)
                        ? prev.filter((v) => v !== option)
                        : [...prev, option],
                    )
                  }
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: selected ? "rgb(62,164,229)" : colors.border,
                    backgroundColor: selected
                      ? "rgba(62,164,229,0.15)"
                      : colors.card,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      color: selected ? "rgb(62,164,229)" : colors.foreground,
                    }}
                  >
                    {option}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          </>
          )}
        </View>

        {identityReady && (
        <View
          style={{ paddingHorizontal: 16, marginTop: 24 }}
          onLayout={rememberSection("audience")}
        >
          <Text style={sectionLabelStyle}>Who you want events with</Text>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              marginBottom: 8,
            }}
          >
            Private — helps us pick which events to surface. Choose one.
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {AUDIENCE_OPTIONS.map((option) => {
              const selected = eventAudience === option;
              return (
                <Pressable
                  key={option}
                  onPress={() => setEventAudience(selected ? "" : option)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: selected ? "rgb(62,164,229)" : colors.border,
                    backgroundColor: selected
                      ? "rgba(62,164,229,0.15)"
                      : colors.card,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      color: selected ? "rgb(62,164,229)" : colors.foreground,
                    }}
                  >
                    {option}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        )}

        <View style={{ paddingHorizontal: 16, marginTop: 8 }}>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              textAlign: "right",
            }}
          >
            Bio: {editBio.length}/150
          </Text>
        </View>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

export default function EditProfileScreen() {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="EditProfile" onGoBack={() => router.back()}>
      <EditProfileScreenContent />
    </ErrorBoundary>
  );
}
