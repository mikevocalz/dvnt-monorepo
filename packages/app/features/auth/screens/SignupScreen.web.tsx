import { rememberSignupContinuation } from "../../../lib/auth/signup-continuation";
import { authPathWithReturn, readReturnToFromUrl } from "../../../lib/auth/return-to";
import { hydrateAuthProfile } from "@dvnt/app/lib/auth/hydrate-auth-profile";
import { useEffect, useRef } from 'react';
import { captureAuthContinuation } from '../../../lib/auth/continuation-guard';
import { useSignupWebStore } from '../stores/signup-web-store';
import { useScreenStoreLifecycle } from '../stores/use-screen-store-lifecycle';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { useForm } from '@tanstack/react-form';
import { useRouter } from 'solito/navigation';
import { toast } from '@dvnt/app/lib/toast';
import { Button } from '../../../components/ui/button';
import { FormInput } from '../../../components/form';
import { signUp } from '../../../lib/auth-client';
import { useAuthStore } from '../../../lib/stores/auth-store';
import { syncAuthUser } from '../../../lib/api/privileged';
import { auth } from '../../../lib/api/auth';
import { Check, Mail, ShieldCheck, Camera } from 'lucide-react';
import { Dialog } from '@dvnt/ui';
import {
  TERMS_OF_SERVICE_MD,
  PRIVACY_POLICY_MD,
} from '../../../lib/legal/content.generated';
import { AUTH_PRIMARY_COLOR as P } from './AuthScreens.shared';
import { validateDateOfBirth } from '../../../lib/utils/age-verification';
import { useStartVerification, useVerificationState } from '../../../lib/hooks/use-age-verification';
import { color, semantic } from "@dvnt/app/lib/theme";

/** Tiny markdown-to-DOM renderer for the legal popovers (headings/bullets/bold). */
function LegalDocBody({ md }: { md: string }) {
  const strip = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1');
  return (
    <div className="max-h-[60vh] overflow-y-auto pr-2 text-sm leading-6 text-white/75">
      {md.split('\n').map((line, i) => {
        if (line.startsWith('### ')) return <h4 key={i} className="mt-4 mb-1 font-bold text-white">{strip(line.slice(4))}</h4>;
        if (line.startsWith('## ')) return <h3 key={i} className="mt-5 mb-1.5 text-[15px] font-bold text-white">{strip(line.slice(3))}</h3>;
        if (line.startsWith('# ')) return <h2 key={i} className="mb-2 text-lg font-extrabold text-white">{strip(line.slice(2))}</h2>;
        if (line.startsWith('- ')) return <p key={i} className="pl-4">• {strip(line.slice(2))}</p>;
        if (!line.trim()) return <div key={i} className="h-2" />;
        return <p key={i}>{strip(line)}</p>;
      })}
    </div>
  );
}

const STEPS = ['User Info', 'Terms', 'Identity', 'Email'] as const;
const signupBirthDateError = (value: string) =>
  !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ? 'Enter your date of birth in YYYY-MM-DD format.'
    : validateDateOfBirth(value).errorMessage;

export function SignupScreen() {
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useScreenStoreLifecycle(useSignupWebStore.getState().reset);
  const isSubmitting = useSignupWebStore((s) => s.isSubmitting);
  const setIsSubmitting = useSignupWebStore((s) => s.setIsSubmitting);
  // Hydration-safe restoration after Didit's full-page redirect.
  const activeStep = useSignupWebStore((s) => s.activeStep);
  const setActiveStep = useSignupWebStore((s) => s.setActiveStep);
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem('dvnt:signup:verification') === 'pending') setActiveStep(2);
    } catch { /* storage may be disabled */ }
  }, []);
  const verificationStartError = useSignupWebStore((s) => s.verificationStartError);
  const setVerificationStartError = useSignupWebStore((s) => s.setVerificationStartError);
  const agreedToTerms = useSignupWebStore((s) => s.agreedToTerms);
  const setAgreedToTerms = useSignupWebStore((s) => s.setAgreedToTerms);
  const legalDoc = useSignupWebStore((s) => s.legalDoc);
  const setLegalDoc = useSignupWebStore((s) => s.setLegalDoc);
  const { setUser } = useAuthStore();
  const verification = useVerificationState();
  const startVerification = useStartVerification();
  useEffect(() => {
    if (activeStep === 2 && verification.data?.state === 'approved') {
      try { window.sessionStorage.removeItem('dvnt:signup:verification'); } catch { /* storage may be disabled */ }
      setVerificationStartError(null);
      setActiveStep(3);
    }
  }, [activeStep, verification.data?.state]);
  // Next app uses Solito/Next routing (no TanStack RouterProvider).
  const router = useRouter();
  const navigate = ({ to }: { to: "/auth/login" | "/auth/verify-email" }) =>
    router.push(authPathWithReturn(to, readReturnToFromUrl('')));

  const form = useForm({
    defaultValues: { email: '', username: '', password: '', dateOfBirth: '' },
    onSubmit: async ({ value }) => {
      const birthDateError = signupBirthDateError(value.dateOfBirth);
      if (birthDateError) {
        toast.error('DVNT is for adults 18 and older', { description: birthDateError });
        setActiveStep(0);
        return;
      }
      if (activeStep === 0) { setActiveStep(1); return; }
      if (activeStep === 1) {
        if (!agreedToTerms) { toast.error('Please accept the terms to continue'); return; }
        // Stay on this step until the account actually exists. This used to
        // advance to step 3 BEFORE awaiting signUp, so tapping "Create account"
        // rendered "Check your email — we sent a verification link" instantly,
        // whatever the server said. A rejected signup (the beta gate, a
        // duplicate email, a timeout) therefore looked like it had succeeded
        // and people waited for an email that was never sent. isSubmitting
        // already drives the button's loading state, so there is no need to
        // move the stepper to show work is happening.
        setIsSubmitting(true);
        try {
          const { data, error } = await signUp.email({ email: value.email, password: value.password, name: value.username, dateOfBirth: value.dateOfBirth, callbackURL: `${window.location.origin}${authPathWithReturn('/auth/verify-email', readReturnToFromUrl(''))}` } as any);
          if (error) throw Object.assign(new Error((error as any).message || 'Signup failed'), { code: (error as any).code });
          if (!data?.user) throw new Error('Could not create account — no user was returned.');
          if (data?.user) {
            rememberSignupContinuation(data.user.id);
            try { window.sessionStorage.setItem('dvnt:signup:verification', 'pending'); } catch { /* optional */ }
            let profile: any;
            try { profile = await syncAuthUser(); } catch { profile = await auth.getProfile(data.user.id, data.user.email); }
            if (profile) setUser(hydrateAuthProfile(profile));
            // Account exists so the authenticated Didit session can be minted,
            // but signup is not considered complete until identity verification
            // passes. New-account participation is server-gated by the rollout
            // policy even if this screen is bypassed.
            setActiveStep(2);
          }
        } catch (err: any) {
          const isExisting =
            err?.code === 'USER_ALREADY_EXISTS' ||
            /already exists/i.test(err?.message || '');
          if (isExisting) {
            // Policy, stated plainly: one account per person.
            toast.error('One account per person', {
              description:
                'An account already exists for this email. DVNT allows one account per person — the same email, or the same name and date of birth, can’t register twice. Sign in instead, or use “Email me a sign-in link” on the sign-in page.',
              duration: 8000,
            });
          } else {
            toast.error('Signup failed', { description: err?.message || 'Something went wrong.' });
          }
        }
        setIsSubmitting(false);
      }
    },
  });

  return (
    <ScrollView style={{ minHeight: '100%' as any, backgroundColor: color.inkDeep }} contentContainerStyle={{ minHeight: 720, justifyContent: 'center', padding: 24 }}>
      <View style={{ position: 'absolute', width: 420, height: 420, borderRadius: 210, backgroundColor: 'rgba(62,164,229,0.18)', top: -140, right: -140, filter: 'blur(56px)' } as any} />
      <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.06)', padding: 28 }}>
        <Text style={{ color: 'rgba(255,255,255,0.50)', fontSize: 11, fontWeight: '900', letterSpacing: 3, textTransform: 'uppercase' }}>DVNT.APP</Text>
        <Text style={{ marginTop: 14, color: semantic.text, fontSize: 36, lineHeight: 40, fontWeight: '900' }}>Create your account</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 22 }}>
          {STEPS.map((label, i) => {
            const isComplete = i < activeStep;
            const isActive = i === activeStep;
            return (
              <View key={label} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
                <View style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: isComplete || isActive ? P : 'rgba(255,255,255,0.25)', backgroundColor: isComplete ? P : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                  {isComplete ? <Check size={14} color={semantic.text} /> : <Text style={{ color: isActive ? P : 'rgba(255,255,255,0.5)', fontSize: 12, fontWeight: '900' }}>{i + 1}</Text>}
                </View>
                <Text style={{ color: isActive || isComplete ? P : 'rgba(255,255,255,0.45)', fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{label}</Text>
              </View>
            );
          })}
        </View>
        {activeStep === 0 && (
          <View style={{ marginTop: 24, gap: 14 }}>
            <FormInput form={form} name="email" label="Email" placeholder="you@example.com" autoCapitalize="none" validators={{ onChange: ({ value }: any) => (!value ? 'Email is required' : !value.includes('@') ? 'Valid email required' : undefined) }} />
            <FormInput form={form} name="username" label="Username" placeholder="yourname" autoCapitalize="none" validators={{ onChange: ({ value }: any) => (!value ? 'Username is required' : undefined) }} />
            <FormInput form={form} name="password" label="Password" placeholder="Create a password" secureTextEntry validators={{ onChange: ({ value }: any) => (!value ? 'Password is required' : value.length < 8 ? 'At least 8 characters' : undefined) }} />
            <FormInput form={form} name="dateOfBirth" label="Date of birth" placeholder="YYYY-MM-DD" autoCapitalize="none" validators={{ onChange: ({ value }: any) => signupBirthDateError(value) || undefined }} />
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, lineHeight: 18 }}>DVNT is for adults 18 and older. Your date of birth is not shown on your profile.</Text>
          </View>
        )}
        {activeStep === 1 && (
          <View style={{ marginTop: 24, gap: 16 }}>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, lineHeight: 21 }}>
              By continuing you agree to DVNT's{' '}
              <Text
                onPress={() => setLegalDoc('terms')}
                style={{ color: P, fontWeight: '700', textDecorationLine: 'underline' }}
                accessibilityRole="button"
              >
                Terms of Service
              </Text>
              {' '}and{' '}
              <Text
                onPress={() => setLegalDoc('privacy')}
                style={{ color: P, fontWeight: '700', textDecorationLine: 'underline' }}
                accessibilityRole="button"
              >
                Privacy Policy
              </Text>
              . Tap either to read it here.
            </Text>
            <Pressable onPress={() => setAgreedToTerms(!agreedToTerms)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: agreedToTerms ? P : 'rgba(255,255,255,0.3)', backgroundColor: agreedToTerms ? P : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {agreedToTerms && <Check size={12} color={semantic.text} />}
              </View>
              <Text style={{ color: semantic.text, fontSize: 14, fontWeight: '600' }}>I agree to the Terms and Privacy Policy</Text>
            </Pressable>
          </View>
        )}
        {activeStep === 2 && (
          <View style={{ marginTop: 24, alignItems: 'center', gap: 12 }}>
            <ShieldCheck size={42} color={P} />
            <Text style={{ color: semantic.text, fontSize: 18, fontWeight: '800', textAlign: 'center' }}>Verify you're an adult</Text>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, textAlign: 'center', lineHeight: 21 }}>
              DVNT is 18+. Complete the secure ID check before your account can participate in the community.
            </Text>
            {verificationStartError && (
              <View accessibilityRole="alert" style={{ width: '100%', borderRadius: 12, padding: 14, backgroundColor: 'rgba(251,113,133,0.10)', borderWidth: 1, borderColor: 'rgba(251,113,133,0.35)', gap: 6 }}>
                <Text style={{ color: '#fda4af', fontSize: 14, fontWeight: '800' }}>We couldn't start your ID check</Text>
                <Text style={{ color: semantic.text, fontSize: 13, lineHeight: 20 }}>{verificationStartError}</Text>
                <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12, lineHeight: 18 }}>Your DVNT account has already been created. You do not need to sign up again. Return and sign in to retry verification later.</Text>
              </View>
            )}
            {verification.data?.state === 'pending' && (
              <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 13, textAlign: 'center' }}>
                Your verification is processing. You can check again after returning from the verification window.
              </Text>
            )}
            {(verification.data?.state === 'retry_required') && (
              <Text style={{ color: '#fb7185', fontSize: 13, textAlign: 'center' }}>
                {verification.data?.message || 'Verification needs another attempt.'}
              </Text>
            )}
            {verification.data?.state === 'rejected' && (
              <Text style={{ color: '#fb7185', fontSize: 13, textAlign: 'center' }}>
                {verification.data?.message || 'This account is not eligible for DVNT.'}
              </Text>
            )}
            {verification.data?.state === 'approved' && (
              <Text style={{ color: '#86efac', fontSize: 13, fontWeight: '700', textAlign: 'center' }}>
                Identity verified. You're ready to finish signup.
              </Text>
            )}
          </View>
        )}
        {activeStep === 3 && (
          <View style={{ marginTop: 24, alignItems: 'center', gap: 12 }}>
            <Mail size={40} color={P} />
            <Text style={{ color: semantic.text, fontSize: 18, fontWeight: '800', textAlign: 'center' }}>Check your email</Text>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, textAlign: 'center' }}>We sent a verification link. Tap it to confirm your email and finish account setup.</Text>
          </View>
        )}
        <View style={{ marginTop: 24, gap: 12 }}>
          {activeStep < 2 && <Button onPress={form.handleSubmit} disabled={isSubmitting} loading={isSubmitting}>{activeStep === 0 ? 'Continue' : 'Create account'}</Button>}
          {activeStep === 2 && verification.data?.state !== 'approved' && verification.data?.state !== 'rejected' && (
            <Button
              loading={startVerification.isPending}
              disabled={startVerification.isPending}
              onPress={async () => {
                const entryUrl = window.location.href;
                const continuation = captureAuthContinuation();
                const stillCurrent = () => active.current && window.location.href === entryUrl && continuation.isCurrent();
                setVerificationStartError(null);
                try {
                  const result = await startVerification.mutateAsync({ returnUrl: window.location.origin + authPathWithReturn('/auth/signup', readReturnToFromUrl('')) });
                  if (!stillCurrent()) return;
                  if (result.status === 'passed') {
                    await verification.refetch();
                    if (!stillCurrent()) return;
                    setActiveStep(3);
                    return;
                  }
                  if (!result.url) throw new Error('No verification link was returned. Please retry.');
                  // Async window.open is blocked by Instagram and many browsers.
                  // Navigate the existing tab; the sessionStorage marker restores step 3.
                  try { window.sessionStorage.setItem('dvnt:signup:verification', 'pending'); } catch { /* optional */ }
                  window.location.assign(result.url);
                } catch (error: any) {
                  if (stillCurrent()) setVerificationStartError(error?.message || 'Please try again in a moment.');
                } finally {
                  continuation.release();
                }
              }}
            >
              <Camera size={16} /> Start secure ID verification
            </Button>
          )}
          {activeStep === 2 && verification.data?.state !== 'rejected' && (
            <Button
              variant="secondary"
              onPress={async () => {
                const entryUrl = window.location.href;
                const continuation = captureAuthContinuation();
                try {
                  const refreshed = await verification.refetch();
                  if (!active.current || window.location.href !== entryUrl || !continuation.isCurrent()) return;
                  if (refreshed.data?.state === 'approved') {
                    setActiveStep(3);
                    navigate({ to: '/auth/verify-email' });
                  } else {
                    toast.message('Verification not finished yet');
                  }
                } finally {
                  continuation.release();
                }
              }}
            >
              {verification.data?.state === 'approved' ? 'Continue' : 'Check verification status'}
            </Button>
          )}
          {activeStep === 3 && <Button onPress={() => navigate({ to: '/auth/verify-email' })}>Open email verification</Button>}
        </View>
        {/* Readable legal popovers — you can read what you're agreeing to. */}
        <Dialog
          open={legalDoc !== null}
          onClose={() => setLegalDoc(null)}
          title={legalDoc === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
        >
          <LegalDocBody md={legalDoc === 'privacy' ? PRIVACY_POLICY_MD : TERMS_OF_SERVICE_MD} />
        </Dialog>

        <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 14 }}>Already have an account?</Text>
          <Pressable onPress={() => navigate({ to: '/auth/login' })}>
            <Text style={{ color: P, fontSize: 14, fontWeight: '700' }}> Sign in</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}
