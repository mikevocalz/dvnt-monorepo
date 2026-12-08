/** Private, publisher-only validation. No production room IDs or user records. */
export const testSeats = ["host", "guest-one", "guest-two"] as const;
export type TestSeat = (typeof testSeats)[number];
export const testSeatLabel: Record<TestSeat, string> = {
  host: "Host",
  "guest-one": "Guest 1",
  "guest-two": "Guest 2",
};

export interface TestPeer {
  seat: TestSeat;
  peerId: string;
}

export interface TestAdmission {
  fishjamId: string;
  peerToken: string;
  peers: TestPeer[];
  seat: TestSeat;
  expiresAt: number;
}
