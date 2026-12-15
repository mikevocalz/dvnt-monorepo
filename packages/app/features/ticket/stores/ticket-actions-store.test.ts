import { test } from "node:test";
import assert from "node:assert/strict";
import { createTicketActionsStore } from "./ticket-actions-store.ts";

test("two ticket action bars keep separate action states and transfer drafts", () => {
  const first = createTicketActionsStore();
  const second = createTicketActionsStore();
  first.getState().setCalendarState("success");
  first.getState().setShareState("error");
  first.getState().setShowTransferModal(true);
  first.getState().setTransferQuery("mike");
  first.getState().setTransferState("loading");
  const other = second.getState();
  assert.deepEqual(
    [other.calendarState, other.shareState, other.transferState, other.showTransferModal, other.transferQuery],
    ["idle", "idle", "idle", false, ""],
  );
});

test("resetTransfer closes the sheet and clears the search but leaves calendar and share alone", () => {
  const store = createTicketActionsStore();
  store.getState().setCalendarState("success");
  store.getState().setShowTransferModal(true);
  store.getState().setTransferQuery("mike");
  store.getState().setTransferState("error");
  store.getState().resetTransfer();
  const s = store.getState();
  assert.deepEqual(
    [s.calendarState, s.transferState, s.showTransferModal, s.transferQuery],
    ["success", "idle", false, ""],
  );
});
