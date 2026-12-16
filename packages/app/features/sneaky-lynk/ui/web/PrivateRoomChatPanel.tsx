"use client";

import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { PrivateRoomMessage } from "../../api/private-room-chat";
import { getSneakyUserLabel } from "../user-labels";
import { SidePanel, type WebMember } from "./room-panels";

type ChatState = { rows: PrivateRoomMessage[]; loaded: boolean; error: boolean; sending: boolean; failedSend: boolean };
const control = "min-h-11 rounded-lg border border-white/20 px-3 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]";

export function PrivateRoomChatPanel({
  target, members, onClose, onAll, onInbox, onSelect, onRead, onSend, roomIdentityControl,
}: {
  target: number | "inbox";
  roomIdentityControl?: ReactNode;
  members: WebMember[];
  onClose: () => void;
  onAll: () => void;
  onInbox: () => void;
  onSelect: (id: number) => void;
  onRead: (target: number | null) => Promise<PrivateRoomMessage[]>;
  onSend: (target: number, requestId: string, message: string) => Promise<void>;
}) {
  const storeRef = useRef<StoreApi<ChatState> | null>(null);
  if (!storeRef.current) storeRef.current = createStore<ChatState>()(() => ({
    rows: [], loaded: false, error: false, sending: false, failedSend: false,
  }));
  const store = storeRef.current;
  const data = useStore(store);
  const actions = useRef({ onRead, onSend });
  actions.current = { onRead, onSend };
  const retrySend = useRef<{ body: string; requestId: string } | null>(null);
  const refresh = useRef<(() => void) | null>(null);
  const activeRef = useRef(false);
  const activeMembers = new Map(members.filter((m) => m.status === "active").map((m) => [m.roomMemberId, m]));
  const peer = target === "inbox" ? undefined : activeMembers.get(target);
  const canRead = target === "inbox" || Boolean(peer);

  useEffect(() => {
    if (!canRead) return;
    let current = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 3000;
    activeRef.current = true;
    const read = async () => {
      if (!current || running || document.hidden) return;
      if (timer) clearTimeout(timer);
      running = true;
      try {
        const messages = await actions.current.onRead(target === "inbox" ? null : target);
        if (current) store.setState({ rows: messages, loaded: true, error: false });
        delay = 3000;
      } catch {
        if (current) store.setState({ rows: [], loaded: true, error: true });
        delay = Math.min(delay * 2, 15000);
      } finally {
        running = false;
        if (current) timer = setTimeout(read, delay);
      }
    };
    const resume = () => { if (!document.hidden) void read(); };
    refresh.current = resume;
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    void read();
    return () => {
      current = false;
      activeRef.current = false;
      refresh.current = null;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      if (timer) clearTimeout(timer);
    };
  }, [canRead, store, target]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (target === "inbox" || !peer || store.getState().sending) return;
    const form = event.currentTarget;
    const message = String(new FormData(form).get("privateMessage") ?? "").trim();
    if (!message || message.length > 800) return;
    const requestId = retrySend.current?.body === message ? retrySend.current.requestId : crypto.randomUUID();
    retrySend.current = { body: message, requestId };
    store.setState({ sending: true, failedSend: false });
    try {
      await actions.current.onSend(target, requestId, message);
      if (!activeRef.current) return;
      form.reset();
      retrySend.current = null;
      refresh.current?.();
    } catch {
      if (activeRef.current) store.setState({ failedSend: true });
    } finally {
      store.setState({ sending: false });
    }
  };
  const peerName = peer && getSneakyUserLabel(peer);
  return (
    <SidePanel open onClose={onClose} title={peerName ? `Chat with ${peerName}` : "Private chat"}>
      <div className="shrink-0 space-y-2 border-b border-white/10 p-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onAll} className={control}>All chat</button>
          {target !== "inbox" && <button type="button" onClick={onInbox} className={control}>Private inbox</button>}
        </div>
        <p className="text-xs text-white/70">Private messages stay between two people in this room. They don’t go to All chat or your account inbox.</p>
      </div>
      {roomIdentityControl}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {!canRead ? <p role="status">This participant is no longer available.</p> :
          data.error ? <p role="status">Private chat isn’t available right now.</p> :
          !data.loaded ? <p role="status">Loading private chat…</p> :
          data.rows.length === 0 ? <p className="text-sm text-white/70">{target === "inbox" ? "No private conversations. Choose someone in People and select Chat." : "No private messages yet."}</p> :
          target === "inbox" ? data.rows.map((item) => {
            const member = activeMembers.get(item.peer_member_id);
            if (!member) return null;
            return <button key={item.peer_member_id} type="button" onClick={() => onSelect(item.peer_member_id)} className={`block w-full min-w-0 py-2 text-left ${control}`}>
              <span className="block font-semibold">{getSneakyUserLabel(member)}</span><span className="block truncate text-white/70">{item.body}</span>
            </button>;
          }) : <ol role="log" aria-live="polite" aria-label="Private messages" className="flex flex-col gap-2">
            {data.rows.slice().reverse().map((item) => (
              <li key={item.message_id} className={`max-w-[90%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm ${item.mine ? "self-end bg-[#1C4563]" : "self-start bg-white/10"}`}>
                <span className="sr-only">{item.mine ? "You: " : peerName + ": "}</span>{item.body}
              </li>
            ))}
          </ol>}
      </div>
      {canRead && peer && target !== "inbox" && <form onSubmit={submit} className="shrink-0 border-t border-white/10 px-3 pt-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
        <label className="block space-y-1 text-xs" htmlFor="lynk-private-message">Private message to {peerName}</label>
        <div className="flex gap-2">
          <input id="lynk-private-message" name="privateMessage" maxLength={800} required autoComplete="off" className={`min-w-0 flex-1 bg-black/20 ${control}`} />
          <button type="submit" disabled={data.sending || data.error || !data.loaded} className={`${control} disabled:opacity-50`}>Send privately</button>
        </div>
        {data.failedSend && <p role="alert" className="mt-2 text-sm text-red-200">Message not sent. Your draft is still here.</p>}
      </form>}
    </SidePanel>
  );
}
