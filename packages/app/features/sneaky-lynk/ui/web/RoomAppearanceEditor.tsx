"use client";

import { useId, useRef, type FormEvent } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { ROOM_AVATARS, roomAvatarUrl, validRoomNickname } from "../../api/room-appearance";

type FormState = { saving: boolean; feedback: string; failed: boolean };

type RoomAppearanceProps = {
  anonymous?: boolean;
  initialName?: string | null;
  initialPreset?: string | null;
  onSave: (nickname: string, preset: string | null) => Promise<void>;
};

export function RoomAppearanceDisclosure(props: RoomAppearanceProps) {
  const ref = useRef<StoreApi<boolean> | null>(null);
  if (!ref.current) ref.current = createStore<boolean>()(() => false);
  const store = ref.current;
  const open = useStore(store);
  const editorId = useId();

  return (
    <div className="flex min-h-0 shrink flex-col border-b border-white/10 px-4 py-1">
      <button type="button" aria-label="Edit my name & avatar" aria-expanded={open} aria-controls={editorId}
        onClick={() => store.setState(!open, true)}
        className="flex min-h-11 w-full shrink-0 items-center justify-between gap-2 rounded-lg px-2 text-left text-sm font-semibold text-white/90 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">
        Edit my name &amp; avatar <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id={editorId} hidden={!open} className="min-h-0 max-h-[min(23rem,44dvh)] overflow-y-auto overscroll-contain pb-2">
        {open && <RoomAppearanceEditor {...props} />}
      </div>
    </div>
  );
}

function RoomAppearanceEditor({ anonymous, initialName, initialPreset, onSave }: RoomAppearanceProps) {
  const ref = useRef<StoreApi<FormState> | null>(null);
  if (!ref.current) ref.current = createStore<FormState>()(() => ({ saving: false, feedback: "", failed: false }));
  const state = useStore(ref.current);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const store = ref.current;
    if (!store || store.getState().saving) return;
    const data = new FormData(event.currentTarget);
    const nickname = String(data.get("nickname") ?? "").trim();
    if (!validRoomNickname(nickname)) {
      store.setState({ feedback: "Use up to 24 letters, numbers, spaces, or simple punctuation.", failed: true });
      return;
    }
    store.setState({ saving: true, feedback: "", failed: false });
    try {
      await onSave(nickname, String(data.get("avatar") || "") || null);
      store.setState({ feedback: "Room identity saved.", failed: false });
    } catch {
      store.setState({ feedback: "Couldn't save your room identity. Try again while still in the room.", failed: true });
    } finally {
      store.setState({ saving: false });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm">
      <p className="font-semibold">Your room identity</p>
      <p className="text-white/70">Changes apply only in this room. {anonymous ? "Avoid using your real name to stay anonymous." : "Your account profile won’t change."}</p>
      <label className="block space-y-1">
        <span>Room nickname</span>
        <input name="nickname" autoComplete="off" maxLength={24} defaultValue={initialName ?? ""} placeholder={anonymous ? "Use my anonymous label" : "Use my profile name"} className="block min-h-11 w-full rounded-lg border border-white/20 bg-black/20 px-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]" />
      </label>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2">Choose an avatar</legend>
        {["", ...Object.keys(ROOM_AVATARS)].map((preset) => {
          const label = ROOM_AVATARS[preset as keyof typeof ROOM_AVATARS] ?? (anonymous ? "Initial" : "Default");
          return <label key={preset} className="block">
            <input type="radio" name="avatar" value={preset} defaultChecked={(initialPreset ?? "") === preset} className="peer sr-only" />
            <span className="flex min-h-12 min-w-12 cursor-pointer items-center justify-center rounded-lg border border-white/20 peer-checked:border-[#379ED8] peer-checked:bg-[#379ED8]/25 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-[#379ED8]">
              {preset ? <img src={roomAvatarUrl(preset)} alt={label} width={40} height={40} className="rounded-md" /> : <span className="px-1 text-[10px]">{label}</span>}
            </span>
          </label>;
        })}
      </fieldset>
      <button type="submit" disabled={state.saving} className="min-h-11 rounded-lg bg-[#327ab3] px-4 font-semibold text-white disabled:opacity-50">{state.saving ? "Saving…" : "Save room identity"}</button>
      {state.feedback && <p role={state.failed ? "alert" : "status"} className="text-white/80">{state.feedback}</p>}
    </form>
  );
}
