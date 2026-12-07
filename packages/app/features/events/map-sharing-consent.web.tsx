"use client";
import { useEffect, useId, useRef } from "react";
import { useMapSharingNavigation } from "./ui/use-map-sharing-navigation.web";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { MAP_SHARING_DISCLOSURE, useMapSharingPrompt } from "./ui/map-sharing-prompt";

type ConsentProps = { active: boolean; promptOnly?: boolean; controlsVisible?: boolean };
export function MapSharingConsent({ active, promptOnly = false, controlsVisible = true }: ConsentProps) {
  const owner = useAuthStore(state => state.user?.authId);
  return owner ? <OwnedConsent key={owner} owner={owner} active={active} promptOnly={promptOnly} controlsVisible={controlsVisible} /> : null;
}
function OwnedConsent({ owner, active, promptOnly, controlsVisible }: { owner: string } & Required<ConsentProps>) {
  // Only Home/Events entry instances auto-prompt once per account on this device. The map keeps manual controls.
  const flow = useMapSharingPrompt(owner, active, promptOnly);
  const shareAndOpenMap = useMapSharingNavigation(owner, flow.share);
  const dialogId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (flow.open && active) { node?.showModal(); cancelButton.current?.focus(); }
    else if (node?.open) node.close();
    return () => { if (node?.open) node.close(); };
  }, [flow.open, active]);
  const busy = flow.consent.busy || flow.location.busy;
  const checking = flow.location.loading || (!flow.location.settings && !flow.location.error);
  return <section aria-label={promptOnly || !controlsVisible ? undefined : "Map sharing"} className={promptOnly || !controlsVisible ? undefined : "rounded-xl border border-white/15 p-4 space-y-3"}>
    {!promptOnly && controlsVisible ? <>
      {checking ? <p role="status" className="text-sm text-white/70">Checking your saved sharing preference…</p> : flow.location.sharing ? <>
      <p className="text-sm">{flow.location.settings?.consentVersion === "events-map-account-v3" ? "Avatar sharing is enabled across your account until you turn it off" : "Your previous sign-in-only sharing choice is still active"}. This is your sharing preference, not confirmation of a current location. Your avatar appears only while a fresh permitted location is available.</p>
      {flow.location.settings?.consentVersion !== "events-map-account-v3" ? <button type="button" disabled={!flow.available || busy} onClick={flow.show} className="min-h-11 underline">Use across devices</button> : null}
    </> : <>
      <p className="text-sm text-white/70">Show your avatar across devices and future sign-ins until you turn sharing off. Each device still needs location permission.</p>
      <button type="button" disabled={!flow.available || busy} onClick={flow.show} className="min-h-11 rounded-xl bg-[#379ED8] px-4 font-semibold text-black disabled:opacity-40">Show my avatar</button>
    </>}
    {flow.success && flow.location.sharing ? <p role="status">Your approximate location was shared. Your avatar will appear as the map refreshes.</p> : null}
      {!flow.open && flow.consent.error ? <p role="alert">{flow.consent.error}</p> : null}
    </> : null}
    {!promptOnly && flow.location.sharing ? <button type="button" disabled={flow.location.busy} onClick={flow.stop} className="min-h-11 rounded-xl border border-white/30 px-4">Stop sharing</button> : null}
    {flow.location.error ? <div role="alert"><p>{flow.location.error}</p>{flow.location.needsLocationStop ? <button type="button" disabled={flow.location.busy} onClick={() => void flow.location.setOverall(false)} className="min-h-11 underline">Turn all location off</button> : <button type="button" onClick={() => void flow.location.refresh()} className="min-h-11 underline">Reload settings</button>}</div> : null}
    <dialog ref={dialog} aria-labelledby={`${dialogId}-title`} aria-describedby={`${dialogId}-description`} onCancel={event => { event.preventDefault(); flow.dismiss(); }} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/20 bg-[#11121d] p-6 text-white backdrop:bg-black/70">
      <h2 id={`${dialogId}-title`} className="text-xl font-semibold">Show your avatar on the map?</h2>
      <p id={`${dialogId}-description`} className="mt-3 text-sm leading-relaxed text-white/80">{MAP_SHARING_DISCLOSURE}</p>
      <p className="mt-3 text-sm text-white/70">Choose Share my location, then Allow if your device asks. Not now keeps you hidden.</p>
      {flow.consent.error ? <p role="alert" className="mt-3 text-sm text-amber-300">{flow.consent.error}</p> : null}
      <div className="mt-5 flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => void shareAndOpenMap()} className="min-h-11 rounded-xl bg-[#379ED8] px-4 font-semibold text-black disabled:opacity-40">{busy ? "Waiting for location…" : "Share my location"}</button>
        <button ref={cancelButton} type="button" onClick={flow.dismiss} className="min-h-11 rounded-xl border border-white/30 px-4">Not now</button>
      </div>
    </dialog>
  </section>;
}
