import { hydrateAuthProfile } from "@dvnt/app/lib/auth/hydrate-auth-profile";
import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { useForm } from '@tanstack/react-form';
import { useRouter } from 'solito/navigation';
import Hls from 'hls.js';
import { toast } from 'sonner';
import { HERO_VIDEO_PLAYLIST, LANDING_COLORS } from '../../screens/landing/theme';
import { Button } from '../../../components/ui/button';
import { FormInput } from '../../../components/form';
import { signIn } from '../../../lib/auth-client';
import { useAuthStore } from '../../../lib/stores/auth-store';
import { useLoginUiStore } from '../../../lib/stores/login-ui-store';
import { syncAuthUser } from '../../../lib/api/privileged';
import { auth } from '../../../lib/api/auth';
import { isStaffReturnTo, readReturnToFromUrl, welcomePathWithReturn, authPathWithReturn } from '../../../lib/auth/return-to';
import { AUTH_PRIMARY_COLOR as P } from './AuthScreens.shared';
import { captureAuthContinuation } from '../../../lib/auth/continuation-guard';
import { getSessionLifecycle } from '../../../lib/auth/session-lifecycle';
import { googleLoginNotice, webGoogleCallbacks } from '../../../lib/auth/web-google-signin';

/**
 * Web login — mirrors the native sign-in screen (app/(auth)/login.tsx): the same
 * dvntapp background video + gradient overlay, "Welcome back" layout, email/
 * password form, and signIn.email → syncAuthUser → setUser flow. Native-only
 * bits are dropped per PROMPT 0 §1: keyboard-aware scroll, deep-link replay, and
 * Apple sign-in (expo-apple-authentication has no web equivalent here).
 */
export function LoginScreen() {
  const { setUser } = useAuthStore();
  const { isSubmitting, beginSubmission, finishSubmission } = useLoginUiStore();
  const router = useRouter();
  const openSignup = () => {
    const destination = readReturnToFromUrl('');
    const path = authPathWithReturn('/auth/signup', destination);
    router.push(path + (destination ? '&' : '?') + 'entry=login');
  };
  const active = useRef(true);
  const submission = useRef<number | null>(null);
  const [googleNotice, setGoogleNotice] = useState<ReturnType<typeof googleLoginNotice>>(null);
  useEffect(() => { setGoogleNotice(googleLoginNotice(window.location.search)); }, []);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (submission.current !== null) finishSubmission(submission.current);
      submission.current = null;
    };
  }, [finishSubmission]);

  // Background video — the SAME live HLS stream as the landing hero
  // (HERO_VIDEO_PLAYLIST). Safari plays HLS natively; Chrome/Firefox via hls.js.
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(HERO_VIDEO_PLAYLIST);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = HERO_VIDEO_PLAYLIST;
    }
    const tryPlay = () => video.play().catch(() => {});
    video.addEventListener('canplay', tryPlay);
    tryPlay();
    return () => {
      video.removeEventListener('canplay', tryPlay);
      hls?.destroy();
    };
  }, []);

  const form = useForm({
    defaultValues: { email: '', password: '' },
    onSubmit: async ({ value }) => {
      const owner = beginSubmission();
      if (owner === null) return;
      submission.current = owner;
      const entryPathname = window.location.pathname;
      let continuation: ReturnType<typeof captureAuthContinuation> | undefined;
      const stillCurrent = () => active.current && submission.current === owner &&
        window.location.pathname === entryPathname &&
        useLoginUiStore.getState().submission === owner && (!continuation || continuation.isCurrent());
      try {
        const { data, error } = await signIn.email({
          email: value.email,
          password: value.password,
        });

        if (!stillCurrent()) return;

        if (error) throw new Error((error as any).message || 'Login failed');

        if (data?.user) {
          const lifecycle = getSessionLifecycle();
          if (!lifecycle.ready || (lifecycle.authId && lifecycle.authId !== data.user.id)) return;
          continuation = captureAuthContinuation();
          // Sync user to the app's users table (creates row if needed), falling
          // back to a direct profile read — same as native.
          let profile: any;
          try {
            profile = await syncAuthUser();
          } catch (syncError: any) {
            console.warn('[Login] syncAuthUser failed:', syncError?.message || syncError);
            profile = await auth.getProfile(data.user.id, data.user.email);
          }

          if (profile) {
            if (!stillCurrent()) return;
            continuation.release();
            setUser(hydrateAuthProfile(profile));
            // First login on this browser → welcome flow (identity + location
            // opt-in). The flow self-skips if the profile already has the data.
            const welcomeDone =
              typeof localStorage !== 'undefined' &&
              !!localStorage.getItem(`dvnt-welcome-${profile.id}`);
            // Honor intent: return to the gated URL the user came from
            // (validated internal-only), else the feed.
            const destination = readReturnToFromUrl('/feed');
            router.replace(welcomeDone || isStaffReturnTo(destination) ? destination : welcomePathWithReturn(destination));
          } else {
            toast.error('Login Failed', { description: 'Could not load user profile from database' });
          }
        } else {
          toast.error('Login Failed', { description: 'Could not load user profile' });
        }
      } catch (err: any) {
        if (!stillCurrent()) return;
        console.error('[Login] Error:', err);
        if (err?.message?.includes('fetch') || err?.message?.includes('network')) {
          toast.error('Connection Error', {
            description: 'Unable to connect to auth server. Please try again later.',
          });
        } else {
          toast.error('Login Failed', {
            description: err?.message || 'Something went wrong. Please try again.',
          });
        }
      } finally {
        continuation?.release();
        finishSubmission(owner);
        if (submission.current === owner) submission.current = null;
      }
    },
  });

  return (
    <View style={styles.container}>
      {/* Background video — same live HLS stream as the landing hero. */}
      <video
        ref={videoRef}
        // eslint-disable-next-line jsx-a11y/media-has-caption
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        style={styles.backgroundVideo as React.CSSProperties}
      />
      {/* Scrim — matches the landing hero gradient over the video. */}
      <View style={styles.overlay} />

      <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Welcome back</Text>
            <Text style={styles.subtitle}>Sign in to your account to continue</Text>
          </View>

          <View style={styles.fields}>
            <FormInput
              form={form}
              name="email"
              label="Email"
              labelClassName="text-white"
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              validators={{
                onChange: ({ value }: any) => {
                  if (!value) return 'Email is required';
                  if (!value.includes('@')) return 'Please enter a valid email';
                  return undefined;
                },
              }}
            />
            <FormInput
              form={form}
              name="password"
              label="Password"
              labelClassName="text-white"
              placeholder="Enter your password"
              secureTextEntry
              validators={{
                onChange: ({ value }: any) => {
                  if (!value) return 'Password is required';
                  if (value.length < 8) return 'Password must be at least 8 characters';
                  return undefined;
                },
              }}
            />

            <View style={styles.forgotRow}>
              <Pressable
                onPress={() => router.push(authPathWithReturn('/auth/forgot-password', readReturnToFromUrl('')))}
                accessibilityRole="link"
              >
                <Text style={[styles.link, { color: P }]}>Forgot password?</Text>
              </Pressable>
            </View>

            <Button onPress={form.handleSubmit} disabled={isSubmitting} loading={isSubmitting}>
              {isSubmitting ? 'Signing in...' : 'Sign in'}
            </Button>

            <View style={styles.dividerRow}>
              <View style={styles.divider} />
              <Text style={styles.or}>Or</Text>
              <View style={styles.divider} />
            </View>

            <Pressable
              onPress={async () => {
                try {
                  const destination = readReturnToFromUrl('');
                  setGoogleNotice(null);
                  const result = await (signIn as any).social({
                    provider: 'google',
                    ...webGoogleCallbacks(window.location.origin, destination),
                  });
                  if (result.error) throw new Error(result.error.message || 'Google sign-in failed');
                } catch (err: any) {
                  toast.error('Google sign-in failed', {
                    description: err?.message || 'Please try again or use email.',
                  });
                }
              }}
              accessibilityRole="button"
              style={styles.googleButton}
            >
              <Text style={styles.googleButtonText}>Continue with Google</Text>
            </Pressable>
            {googleNotice ? (
              <View accessibilityRole="alert" style={{ gap: 8 }}>
                <Text style={{ color: '#fda4af', fontSize: 13, lineHeight: 18 }}>{googleNotice.message}</Text>
                {googleNotice.signup ? (
                  <Pressable accessibilityRole="link" onPress={openSignup}>
                    <Text style={[styles.link, { color: P }]}>Create an account to continue</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, lineHeight: 18 }}>
              New to DVNT? Create your 18+ account with your date of birth first, then sign in or link Google or Apple.
            </Text>

            {/* B1/B4: passwordless entry — BetterAuth mints/verifies the link,
                the social-callback page completes the session + welcome flow. */}
            <Pressable
              onPress={async () => {
                const email = (form.getFieldValue('email') as string | undefined)?.trim();
                if (!email || !email.includes('@')) {
                  toast.error('Enter your email above first', {
                    description: 'We’ll send a one-tap sign-in link to it.',
                  });
                  return;
                }
                try {
                  const destination = readReturnToFromUrl('');
                  const query = destination ? `?returnTo=${encodeURIComponent(destination)}` : '';
                  const { error } = await (signIn as any).magicLink({
                    email,
                    callbackURL: `${window.location.origin}/auth/social-callback${query}`,
                  });
                  if (error) throw new Error(error.message || 'Could not send the link');
                  toast.success('Link sent', {
                    description: `Check ${email} — the link signs you in with one tap.`,
                  });
                } catch (err: any) {
                  toast.error('Could not send the link', {
                    description: err?.message || 'Please try again.',
                  });
                }
              }}
              accessibilityRole="button"
              style={{ paddingVertical: 4 }}
            >
              <Text style={[styles.link, { color: P, textAlign: 'center', fontSize: 14 }]}>
                Email me a sign-in link
              </Text>
            </Pressable>

            <View style={styles.signupRow}>
              <Text style={styles.muted}>Don't have an account?</Text>
              <Pressable
                onPress={openSignup}
                accessibilityRole="link"
              >
                <Text style={[styles.link, styles.signupLink, { color: P }]}>Sign up</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: LANDING_COLORS.bg, minHeight: '100vh' as unknown as number },
  flex: { flex: 1 },
  backgroundVideo: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  } as unknown as Record<string, unknown>,
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(({
      backgroundImage:
        'linear-gradient(180deg, rgba(2,3,10,0.55) 0%, rgba(20,6,40,0.45) 40%, rgba(2,3,10,0.82) 100%)',
    } as any) as object),
  },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 48 },
  card: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    gap: 20,
    // Readable scrim over the (variably-bright) background video.
    backgroundColor: 'rgba(2,3,10,0.62)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 28,
    paddingVertical: 32,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(({ backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' } as any) as object),
  },
  header: { alignItems: 'center', marginVertical: 24 },
  title: { color: '#fff', fontSize: 30, lineHeight: 36, fontWeight: '800' },
  subtitle: { color: 'rgba(255,255,255,0.7)', fontSize: 15, marginTop: 12 },
  fields: { gap: 16 },
  forgotRow: { alignItems: 'flex-end' },
  link: { fontSize: 14, fontWeight: '600' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  divider: { flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  googleButton: {
    height: 48,
    borderRadius: 10,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleButtonText: { color: '#1f1f1f', fontSize: 15, fontWeight: '700' },
  or: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  signupRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  muted: { color: 'rgba(255,255,255,0.7)' },
  signupLink: { fontWeight: '700' },
});
