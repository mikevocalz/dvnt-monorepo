import { rememberReviewReturn } from "../../../lib/auth/review-return";
import { readReturnToFromUrl } from "../../../lib/auth/return-to";
import { captureAuthContinuation } from "../../../lib/auth/continuation-guard";
import { useLocationSettings } from "@dvnt/app/lib/hooks/use-member-map";
import { locationAllowedFor, useLocationAccessStore } from "@dvnt/app/lib/stores/location-access-store";
import { useEffect, useRef } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { useRouter, useSearchParams } from 'solito/navigation';
import { toast } from '@dvnt/app/lib/toast';
import { MapPin, Check } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { useAuthStore } from '../../../lib/stores/auth-store';
import { useEventsLocationStore, type City } from '../../../lib/stores/events-location-store';
import { usersApi } from '../../../lib/api/users';
import { citiesApi } from '../../../lib/api/cities';
import { supabase } from '../../../lib/supabase/client';
import { IDENTITY_OPTIONS, AUDIENCE_OPTIONS } from '../../../lib/constants/identity';
import { fetchOwnIdentity, onboardingState } from '../../../lib/profile/own-identity';
import { onboardingCheckpoint, onboardingFailure } from '@dvnt/observability/flows';
import { AUTH_PRIMARY_COLOR as P } from './AuthScreens.shared';
import { fetchNewMemberProgress } from '../../../lib/profile/new-member-progress';
import { useWelcomeStore } from '../stores/welcome-store';
import { useScreenStoreLifecycle } from '../stores/use-screen-store-lifecycle';
import { color, semantic } from "@dvnt/app/lib/theme";

/**
 * Post-signup welcome flow (web): identity → event audience → location.
 * Collected for event/feed filtering; private, never shown on the profile.
 * Login routes here once per user (localStorage flag) — the screen
 * self-skips to /feed when the profile already has the data.
 */

export const welcomeDoneKey = (userId: string) => `dvnt-welcome-${userId}`;

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 999,
        borderWidth: 1.5,
        borderColor: selected ? P : 'rgba(255,255,255,0.18)',
        backgroundColor: selected ? 'rgba(62,164,229,0.16)' : 'rgba(255,255,255,0.04)',
      }}
    >
      {selected ? <Check size={14} color={P} /> : null}
      <Text style={{ color: selected ? '#fff' : 'rgba(255,255,255,0.75)', fontSize: 14, fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function WelcomeScreen() {
  const locationAccess = useLocationSettings();
  const router = useRouter();
  const search = useSearchParams()?.toString() ?? '';
  const checkRevision = useRef(0);
  const checkingAccount = useRef<ReturnType<typeof captureAuthContinuation> | null>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; checkRevision.current += 1; checkingAccount.current?.release(); }; }, []);
  const user = useAuthStore((s) => s.user);
  const updateUser = useAuthStore((s) => s.updateUser);
  useScreenStoreLifecycle(useWelcomeStore.getState().reset);
  const step = useWelcomeStore((s) => s.step);
  const identity = useWelcomeStore((s) => s.identity);
  const audience = useWelcomeStore((s) => s.audience);
  const saving = useWelcomeStore((s) => s.saving);
  const locating = useWelcomeStore((s) => s.locating);
  // Result of reading the member's saved identity. "error" is NOT "needed".
  const check = useWelcomeStore((s) => s.check);
  const { setStep, setIdentity, setAudience, setSaving, setLocating, setCheck } = useWelcomeStore.getState();

  const markDoneAndGo = () => {
    if (user?.id && typeof localStorage !== 'undefined') {
      localStorage.setItem(welcomeDoneKey(user.id), '1');
    }
    router.replace(readReturnToFromUrl('/feed'));
  };

  // If identity is already saved (maybe on mobile), skip straight to the feed.
  // A failed read is "unknown", not "not onboarded": show a retry instead of
  // the questions, so stored answers are never re-asked or overwritten on a
  // read that only failed.
  const checkIdentity = async (userId: string) => {
    checkingAccount.current?.release();
    const continuation = captureAuthContinuation();
    checkingAccount.current = continuation;
    const revision = ++checkRevision.current;
    const entryUrl = window.location.href;
    const stillCurrent = () => active.current && checkRevision.current === revision &&
      window.location.href === entryUrl && continuation.isCurrent() && useAuthStore.getState().user?.id === userId;
    setCheck('checking');
    // Newly verified signups MUST do photo -> first published post BEFORE the
    // optional location/interests welcome questions or the main app.
    try {
      const progress = await fetchNewMemberProgress();
      if (!stillCurrent()) return;
      if (progress.step === 'photo' || progress.step === 'first_post') {
        rememberReviewReturn(userId, readReturnToFromUrl(''));
      }
      if (progress.step === 'photo') { router.replace('/feed/onboarding/photo'); return; }
      if (progress.step === 'first_post') { router.replace('/feed/create'); return; }
      if (progress.step === 'complete') { router.replace(readReturnToFromUrl('/feed')); return; }
    } catch {
      // A network error is not proof onboarding is complete. The shared
      // site guard will retry rather than setting a client "done" flag.
    }
    if (!stillCurrent()) return;
    const result = await fetchOwnIdentity(supabase, userId);
    if (!stillCurrent()) return;
    const state = onboardingState(result);
    if (state === 'unknown') {
      setCheck('error');
      return;
    }
    if (state === 'done' && result.ok) {
      updateUser({
        sexuality: result.identity.sexuality,
        eventAudience: result.identity.eventAudience || undefined,
      });
      markDoneAndGo();
      return;
    }
    setCheck('needed');
  };

  useEffect(() => {
    if (!user?.id) return;
    void checkIdentity(user.id);
    return () => { checkRevision.current += 1; checkingAccount.current?.release(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, search]);

  const toggleIdentity = (label: string) =>
    setIdentity((prev) =>
      prev.includes(label) ? prev.filter((i) => i !== label) : [...prev, label],
    );

  const savePreferences = async () => {
    if (!identity.length && !audience) {
      // Nothing chosen — the edge function requires at least one field.
      setStep(2);
      return;
    }
    setSaving(true);
    try {
      await usersApi.updateProfile({
        ...(identity.length ? { sexuality: identity } : {}),
        ...(audience ? { eventAudience: audience } : {}),
      });
      updateUser({ sexuality: identity, eventAudience: audience || undefined });
      onboardingCheckpoint('profile.identity_saved');
      setStep(2);
    } catch (err: any) {
      // Captured (B5) — a silent toast hid the live "Failed to send a request
      // to the Edge Function" failure from Sentry entirely.
      onboardingFailure('profile.identity_saved', err);
      toast.error('Could not save preferences', {
        description: err?.message || 'Please try again.',
      });
    }
    setSaving(false);
  };

  const enableLocation = async () => {
    const owner = useAuthStore.getState().user?.authId;
    await locationAccess.setOverall(true);
    if (!locationAllowedFor(owner)) return;
    const generation = useLocationAccessStore.getState().generation;
    const observationSession = useLocationAccessStore.getState().settings?.sessionKey;
    const allowed = () => useAuthStore.getState().user?.authId === owner && locationAllowedFor(owner) && useLocationAccessStore.getState().generation === generation;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Location unavailable', { description: 'Your browser does not support location.' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (!allowed()) { setLocating(false); return; }
        const { latitude, longitude } = pos.coords;
        const { setDeviceLocation, setLocationMode, setActiveCity } =
          useEventsLocationStore.getState();
        setDeviceLocation(latitude, longitude, { observedAt: pos.timestamp, ownerAuthId: owner, sessionKey: observationSession });
        setLocationMode('device');
        try {
          // Snap to the nearest known city so event filters have a name.
          const cities: City[] = await citiesApi.getCities();
          let nearest: City | null = null;
          let best = Infinity;
          for (const c of cities) {
            const d = (c.lat - latitude) ** 2 + (c.lng - longitude) ** 2;
            if (d < best) {
              best = d;
              nearest = c;
            }
          }
          if (!allowed()) { setLocating(false); return; }
          if (nearest) setActiveCity(nearest);
          toast.success(nearest ? `Showing events near ${nearest.name}` : 'Location enabled');
        } catch {
          toast.success('Location enabled');
        }
        setLocating(false);
        markDoneAndGo();
      },
      () => {
        setLocating(false);
        toast.error('Location was blocked', {
          description: 'You can enable it anytime from the events page.',
        });
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  };

  const steps: {
    title: string;
    subtitle: string;
    body: React.ReactNode;
    footer: React.ReactNode;
  }[] = [
    {
      title: 'I am…',
      subtitle: 'Pick all that fit. Private — used only to tune your events and feed, never shown on your profile.',
      body: (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {IDENTITY_OPTIONS.map((label) => (
            <Chip key={label} label={label} selected={identity.includes(label)} onPress={() => toggleIdentity(label)} />
          ))}
        </View>
      ),
      footer: <Button onPress={() => setStep(1)}>Continue</Button>,
    },
    {
      title: 'Looking for events with…',
      subtitle: 'We’ll put these events first. You can change this anytime in settings.',
      body: (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {AUDIENCE_OPTIONS.map((label) => (
            <Chip key={label} label={label} selected={audience === label} onPress={() => setAudience(audience === label ? '' : label)} />
          ))}
        </View>
      ),
      footer: (
        <Button onPress={savePreferences} disabled={saving} loading={saving}>
          Continue
        </Button>
      ),
    },
    {
      title: 'See what’s near you',
      subtitle: 'Turn on location to see events happening around you — not everywhere. Only used while you browse.',
      body: (
        <View style={{ alignItems: 'center', paddingVertical: 18 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(62,164,229,0.16)',
              borderWidth: 1,
              borderColor: 'rgba(62,164,229,0.4)',
            }}
          >
            <MapPin size={32} color={P} />
          </View>
        </View>
      ),
      footer: (
        <Button onPress={enableLocation} disabled={locating} loading={locating}>
          Enable location
        </Button>
      ),
    },
  ];

  const current = steps[step];

  if (check !== 'needed') {
    return (
      <View style={{ minHeight: 720, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16, backgroundColor: color.inkDeep }}>
        {check === 'checking' ? (
          <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14 }}>Loading…</Text>
        ) : (
          <>
            <Text style={{ color: semantic.text, fontSize: 17, fontWeight: '700', textAlign: 'center' }}>
              Couldn&apos;t load your profile
            </Text>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, textAlign: 'center' }}>
              Check your connection and try again.
            </Text>
            <Button onPress={() => user?.id && void checkIdentity(user.id)}>Try again</Button>
            {/* Leave without the done flag, so welcome is offered again. */}
            <Pressable onPress={() => router.replace(readReturnToFromUrl('/feed'))} accessibilityRole="button">
              <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 14, fontWeight: '700' }}>Not now</Text>
            </Pressable>
          </>
        )}
      </View>
    );
  }

  return (
    <ScrollView
      style={{ minHeight: '100%' as any, backgroundColor: color.inkDeep }}
      contentContainerStyle={{ minHeight: 720, justifyContent: 'center', padding: 24 }}
    >
      <View style={{ position: 'absolute', width: 420, height: 420, borderRadius: 210, backgroundColor: 'rgba(62,164,229,0.18)', top: -140, right: -140, filter: 'blur(56px)' } as any} />
      <View style={{ position: 'absolute', width: 340, height: 340, borderRadius: 170, backgroundColor: 'rgba(255,109,193,0.10)', bottom: -120, left: -120, filter: 'blur(54px)' } as any} />
      <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.06)', padding: 28 }}>
        <Text style={{ color: 'rgba(255,255,255,0.50)', fontSize: 11, fontWeight: '900', letterSpacing: 3, textTransform: 'uppercase' }}>
          Welcome to DVNT
        </Text>
        <Text style={{ marginTop: 14, color: semantic.text, fontSize: 32, lineHeight: 38, fontWeight: '900' }}>{current.title}</Text>
        <Text style={{ marginTop: 10, color: 'rgba(255,255,255,0.65)', fontSize: 14, lineHeight: 21 }}>{current.subtitle}</Text>

        <View style={{ marginTop: 24 }}>{current.body}</View>

        <View style={{ marginTop: 28, gap: 12 }}>
          {current.footer}
          <Pressable onPress={step === 2 ? markDoneAndGo : () => (step === 1 ? savePreferences() : setStep(step + 1))} accessibilityRole="button">
            <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 14, fontWeight: '700', textAlign: 'center' }}>
              {step === 2 ? 'Not now' : 'Skip'}
            </Text>
          </Pressable>
        </View>

        {/* Progress — pink accent matches the mobile onboarding brand dot. */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 24 }}>
          {steps.map((_, i) => (
            <View
              key={i}
              style={{
                width: i === step ? 18 : 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: i === step ? color.magenta : 'rgba(255,255,255,0.25)',
              }}
            />
          ))}
        </View>
      </View>
    </ScrollView>
  );
}
