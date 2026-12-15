"use client";

import { useRef, type FormEvent } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { ROOM_AVATARS, roomAvatarUrl, validRoomNickname } from "../../api/room-appearance";

type FormState = { saving: boolean; feedback: string; failed: boolean };

export function RoomAppearanceEditor({
  initialName, initialPreset, onSave,
}: {
  initialName?: string | null;
  initialPreset?: string | null;
  onSave: (nickname: string, preset: string | null) => Promise<void>;
}) {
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
      <p className="text-white/70">Others in this room see this nickname and avatar, not your profile. Avoid using your real name.</p>
      <label className="block space-y-1">
        <span>Room nickname</span>
        <input name="nickname" autoComplete="off" maxLength={24} defaultValue={initialName ?? ""} placeholder="Use my anonymous label" className="block min-h-11 w-full rounded-lg border border-white/20 bg-black/20 px-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]" />
      </label>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2">Choose an avatar</legend>
        {["", ...Object.keys(ROOM_AVATARS)].map((preset) => {
          const label = ROOM_AVATARS[preset as keyof typeof ROOM_AVATARS] ?? "Initial";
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
