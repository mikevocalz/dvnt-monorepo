import { useEffect, useRef } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { useForm } from '@tanstack/react-form';
import { useRouter, useSearchParams } from 'solito/navigation';
import { toast } from '@dvnt/app/lib/toast';
import { Button } from '../../../components/ui/button';
import { FormInput } from '../../../components/form';
import { authClient, submitPasswordReset } from '../../../lib/auth-client';
import { Check, AlertCircle, ShieldCheck, ArrowLeft } from 'lucide-react';
import { AUTH_PRIMARY_COLOR as P, AUTH_DESTRUCTIVE_COLOR as D } from './AuthScreens.shared';
import { authPathWithReturn, readReturnToFromUrl } from '../../../lib/auth/return-to';
import { captureAuthContinuation } from '../../../lib/auth/continuation-guard';
import { useResetPasswordStore } from '../stores/reset-password-store';
import { useScreenStoreLifecycle } from '../stores/use-screen-store-lifecycle';
import { color, semantic } from "@dvnt/app/lib/theme";

type Status = 'checking' | 'ready' | 'success' | 'invalid';

export function ResetPasswordScreen() {
  useScreenStoreLifecycle(useResetPasswordStore.getState().reset);
  const status = useResetPasswordStore((s) => s.status);
  const isSubmitting = useResetPasswordStore((s) => s.isSubmitting);
  const setStatus = useResetPasswordStore((s) => s.setStatus);
  const setIsSubmitting = useResetPasswordStore((s) => s.setIsSubmitting);
  // Next app uses Solito/Next routing (no TanStack RouterProvider).
  const router = useRouter();
  const navigate = ({ to }: { to: '/auth/login' | '/auth/forgot-password' }) => router.push(authPathWithReturn(to, readReturnToFromUrl('')));
  const active = useRef(true);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const continuation = useRef<ReturnType<typeof captureAuthContinuation> | null>(null);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; continuation.current?.release(); if (redirectTimer.current) clearTimeout(redirectTimer.current); };
  }, []);
  // Recovery token from the email link (?token=…). Web reset is TOKEN-BASED —
  // the link is first-party and carries the token; we do NOT rely on a session
  // cookie (which Better Auth sets on the Supabase domain, not the app domain).
  const search = useSearchParams();
  const token = search?.get('token') ?? undefined;

  useEffect(() => {
    // A token in the URL is all we need — show the form immediately.
    if (token) {
      setStatus('ready');
      return;
    }
    // No token → fall back to the legacy session check.
    authClient.getSession().then(({ data }: any) => setStatus(data ? 'ready' : 'invalid')).catch(() => setStatus('invalid'));
  }, [token]);

  const form = useForm({
    defaultValues: { password: '', confirmPassword: '' },
    onSubmit: async ({ value }) => {
      continuation.current?.release();
      const guard = captureAuthContinuation();
      continuation.current = guard;
      const entryUrl = window.location.href;
      const stillCurrent = () => active.current && continuation.current === guard &&
        guard.isCurrent() && window.location.href === entryUrl;
      setIsSubmitting(true);
      try {
        const response = await submitPasswordReset(value.password, token);
        if (!stillCurrent()) return;
        if ((response as any)?.error) { toast.error('Reset failed', { description: (response as any).error.message || 'Could not update password.' }); return; }
        setStatus('success');
        toast.success('Password updated', { description: 'Your new password is set.' });
        redirectTimer.current = setTimeout(() => {
          if (stillCurrent()) navigate({ to: '/auth/login' });
          guard.release();
        }, 1800);
      } catch (err: any) {
        if (stillCurrent()) toast.error('Reset failed', { description: err?.message || 'Could not update password.' });
      } finally { setIsSubmitting(false); }
    },
  });

  if (status === 'checking') return <View style={{ flex: 1, backgroundColor: color.inkDeep, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 15 }}>Validating your recovery link…</Text></View>;

  if (status === 'success') return (
    <View style={{ flex: 1, backgroundColor: color.inkDeep, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 32 }}>
      <View style={{ width: 80, height: 80, borderRadius: 24, backgroundColor: 'rgba(62,164,229,0.12)', alignItems: 'center', justifyContent: 'center' }}><Check size={36} color={P} /></View>
      <Text style={{ color: semantic.text, fontSize: 24, fontWeight: '900', textAlign: 'center' }}>Password updated</Text>
      <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, textAlign: 'center' }}>Heading back to sign in now.</Text>
    </View>
  );

  if (status === 'invalid') return (
    <ScrollView style={{ minHeight: '100%' as any, backgroundColor: color.inkDeep }} contentContainerStyle={{ minHeight: 720, justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 24, alignItems: 'center' }}>
        <View style={{ width: 80, height: 80, borderRadius: 24, backgroundColor: 'rgba(240,82,82,0.12)', alignItems: 'center', justifyContent: 'center' }}><AlertCircle size={36} color={D} /></View>
        <Text style={{ color: semantic.text, fontSize: 24, fontWeight: '900', textAlign: 'center' }}>This link is no longer valid</Text>
        <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 14, textAlign: 'center', lineHeight: 22 }}>Recovery links expire. Request a fresh email to continue.</Text>
        <View style={{ width: '100%', gap: 12 }}>
          <Button onPress={() => navigate({ to: '/auth/forgot-password' })}>Request a new recovery link</Button>
          <Button variant="secondary" onPress={() => navigate({ to: '/auth/login' })}>Back to sign in</Button>
        </View>
      </View>
    </ScrollView>
  );

  return (
    <ScrollView style={{ minHeight: '100%' as any, backgroundColor: color.inkDeep }} contentContainerStyle={{ minHeight: 720, justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 28 }}>
        <Pressable onPress={() => navigate({ to: '/auth/login' })} style={{ alignSelf: 'flex-start' }}><ArrowLeft size={24} color={semantic.text} /></Pressable>
        <View style={{ gap: 8 }}>
          <Text style={{ color: semantic.text, fontSize: 32, fontWeight: '900' }}>Create a new password</Text>
          <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 15, lineHeight: 23 }}>Choose a strong password you haven't used for DVNT before.</Text>
        </View>
        <View style={{ borderRadius: 16, borderWidth: 1, borderColor: color.hairline, backgroundColor: 'rgba(255,255,255,0.05)', padding: 16 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}><ShieldCheck size={18} color={P} /><Text style={{ flex: 1, color: 'rgba(255,255,255,0.65)', fontSize: 13, lineHeight: 20 }}>Saving here will replace your old password immediately.</Text></View>
        </View>
        <View style={{ gap: 14 }}>
          <FormInput form={form} name="password" label="New Password" placeholder="Enter new password" secureTextEntry validators={{ onChange: ({ value }: any) => (!value ? 'Password is required' : value.length < 8 ? 'At least 8 characters' : undefined) }} />
          <FormInput form={form} name="confirmPassword" label="Confirm Password" placeholder="Re-enter new password" secureTextEntry validators={{ onChangeListenTo: ['password'], onChange: ({ value, fieldApi }: any) => { const pw = fieldApi.form.getFieldValue('password'); return !value ? 'Please confirm' : value !== pw ? 'Passwords do not match' : undefined; } }} />
          <Button onPress={form.handleSubmit} disabled={isSubmitting} loading={isSubmitting}>{isSubmitting ? 'Saving...' : 'Save new password'}</Button>
        </View>
      </View>
    </ScrollView>
  );
}
