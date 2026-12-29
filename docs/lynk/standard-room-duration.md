# Standard Sneaky Lynk duration

New standard rooms have a server-owned deadline: five minutes for free hosts
and 30 minutes for all paid Sneaky Lynk and DVNT membership plans. Existing
room records are not rewritten. The room's 50-seat configuration, host controls,
monthly session allowances, and subscription prices are unchanged.

The creation handler writes an absolute `video_rooms.ends_at`. The join and
peer-grant checks reject expired rooms; the existing expiry sweeps close
expired application rooms and revoke their Fishjam media. Clients use the
returned deadline, including on reconnect, not a fresh local 30-minute timer.
Paid expiry is a normal end, not a subscription upsell.

Paid ticketed event rooms keep their event deadline and existing inventory
rules; the paid-event lifecycle lifts the standard host-plan deadline.
Personal calls retain their separate policy. No live migration, billing
change, or production release is included in this patch. Coordinate updated
paid-plan disclosures with release and existing subscriber terms before rollout.
