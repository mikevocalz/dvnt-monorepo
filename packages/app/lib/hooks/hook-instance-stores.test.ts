/**
 * node --test packages/app/lib/hooks/hook-instance-stores.test.ts
 *
 * Hooks here run once per calling component, and several callers can be
 * mounted together (two upload fields, a typing indicator per conversation,
 * the settings screen and the map both reading location settings). Each call
 * creates its own store; these tests hold that callers never share state.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createMediaUploadStore } from "./media-upload-store.ts";
import { createPlacesAutocompleteStore } from "./places-autocomplete-store.ts";
import { createTypingIndicatorStore } from "./typing-indicator-store.ts";
import {
  createLocationSettingsUiStore,
  createMapSharingConsentStore,
  createMemberMapPresenceStore,
} from "./member-map-stores.ts";

test("two uploads report progress separately and reset to idle", () => {
  const avatar = createMediaUploadStore();
  const cover = createMediaUploadStore();
  avatar.getState().setIsUploading(true);
  avatar.getState().setProgress(60);
  avatar.getState().setError("Upload failed");
  assert.deepEqual([cover.getState().isUploading, cover.getState().progress, cover.getState().error], [false, 0, null]);
  avatar.getState().reset();
  const idle = avatar.getState();
  assert.deepEqual(
    [idle.isUploading, idle.isCompressing, idle.progress, idle.compressionProgress, idle.error, idle.statusMessage],
    [false, false, 0, 0, null, null],
  );
});

test("place search is per field and seeded with its value", () => {
  const a = createPlacesAutocompleteStore<{ placeId: string }>("Harlem");
  const b = createPlacesAutocompleteStore<{ placeId: string }>("");
  a.getState().setPredictions([{ placeId: "x" }]);
  a.getState().setShowDropdown(true);
  assert.equal(a.getState().input, "Harlem");
  assert.deepEqual(b.getState().predictions, []);
  assert.equal(b.getState().showDropdown, false);
});

test("typing users are tracked per conversation without duplicates", () => {
  const dm = createTypingIndicatorStore();
  const group = createTypingIndicatorStore();
  dm.getState().addTypingUser("u1");
  dm.getState().addTypingUser("u1");
  dm.getState().addTypingUser("u2");
  assert.deepEqual(dm.getState().typingUsers, ["u1", "u2"]);
  dm.getState().removeTypingUser("u1");
  assert.deepEqual(dm.getState().typingUsers, ["u2"]);
  assert.deepEqual(group.getState().typingUsers, []);
});

test("location settings, sharing consent and map presence are per caller", () => {
  const settingsScreen = createLocationSettingsUiStore(1_000);
  const mapScreen = createLocationSettingsUiStore(1_000);
  settingsScreen.getState().setBusy(true);
  settingsScreen.getState().setFailedEnable("sharing");
  assert.deepEqual([mapScreen.getState().busy, mapScreen.getState().failedEnable], [false, null]);

  const consent = createMapSharingConsentStore();
  consent.getState().setError("Could not start sharing. Please try again.");
  assert.equal(createMapSharingConsentStore().getState().error, null);

  const presence = createMemberMapPresenceStore(0);
  const area = { owner: "a", generation: 1, latitude: 40.7, longitude: -73.9, expiresAt: new Date(60_000).toISOString() };
  presence.getState().setLocalArea(area);
  presence.getState().expireLocalArea(59_999);
  assert.deepEqual(presence.getState().localArea, area, "kept before it expires");
  presence.getState().expireLocalArea(60_000);
  assert.equal(presence.getState().localArea, null, "dropped once it expires");
});
