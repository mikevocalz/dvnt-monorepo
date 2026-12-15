export interface PrivateRoomMessage {
  message_id: number;
  peer_member_id: number;
  mine: boolean;
  body: string;
  created_at: string;
}
