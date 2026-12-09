import test from "node:test";
import assert from "node:assert/strict";
import { eventLynkCardModel, eventLynkWaitingLabel, type EventLynkCardProps, type EventLynkGuestContext } from "./event-lynk-card-model.ts";

const base: EventLynkCardProps = {roomId:"linked-room",signedIn:true,mayHost:true,view:null,isLoading:false,isError:false,isTerminal:false,isLive:false,isOpening:false,onOpen:()=>{},onRetry:()=>{}};

test("guests and signed-out viewers cannot see host-only state or presence",()=>{
 for(const role of [{mayHost:false},{signedIn:false}]){
  const m=eventLynkCardModel({...base,...role,isLive:true,isTerminal:true,isError:true,view:{state:"live",waiting:[],count:30}});
  assert.equal(m.showRoster,false);assert.equal(m.live,false);assert.equal(m.terminal,false);assert.equal(m.error,false);assert.equal(m.badge,"Members only");
 }
});
test("only server lifecycle state produces scheduled, ready, live and ended presentation",()=>{
 assert.equal(eventLynkCardModel(base).badge,"Host access");
 for(const [state,label] of [["scheduled","Scheduled"],["ready","Ready to start"]] as const) assert.equal(eventLynkCardModel({...base,view:{state,count:0,waiting:[]}}).badge,label);
 assert.equal(eventLynkCardModel({...base,isLive:true}).action,"Enter event Lynk");
 assert.equal(eventLynkCardModel({...base,isTerminal:true}).disabled,true);
 assert.equal(eventLynkCardModel({...base,isLoading:true}).disabled,true);
 assert.equal(eventLynkCardModel({...base,isOpening:true}).disabled,true);
});
test("waiting copy handles empty, one and a crowd without admission promises",()=>{
 assert.equal(eventLynkWaitingLabel(0),"No one waiting yet");assert.equal(eventLynkWaitingLabel(1),"1 person waiting");assert.equal(eventLynkWaitingLabel(30),"30 people waiting");
 assert.match(eventLynkCardModel(base).guidance ?? "",/available space/);
 assert.match(eventLynkCardModel({...base,mayHost:false}).guidance ?? "",/verification/);
});

// ── An event that is not a ticketed Sneaky Lynk event: the page passes no guest context.

const LEGACY_GUEST = {
  host: false, terminal: false, live: false, loading: false, error: false, disabled: false,
  badge: "Members only",
  title: "Your event. Your people.",
  description: "One room, linked to this event. Sign in with the account you use for your ticket or invitation.",
  action: "Enter event Lynk",
  guidance: "If the host hasn’t started, you’ll wait in this event’s room. Entry depends on event access, verification and available space.",
  showRoster: false,
};
const legacy = (m: ReturnType<typeof eventLynkCardModel>) => ({
  host: m.host, terminal: m.terminal, live: m.live, loading: m.loading, error: m.error, disabled: m.disabled,
  badge: m.badge, title: m.title, description: m.description, action: m.action, guidance: m.guidance, showRoster: m.showRoster,
});

test("an event with a companion Lynk keeps its guest card word for word, whatever the clock says",()=>{
 for(const guest of [undefined,null]) for(const now of [0,Date.parse("2026-12-05T00:00:00Z")]) {
  const m=eventLynkCardModel({...base,mayHost:false,guest},now);
  assert.deepEqual(legacy(m),LEGACY_GUEST);
  assert.deepEqual([m.guestState,m.actionKind,m.when,m.secondaryAction,m.showGuidance,m.liveBadge],[null,"open",null,null,true,false]);
  assert.deepEqual(legacy(eventLynkCardModel({...base,mayHost:false,signedIn:false,guest},now)),{...LEGACY_GUEST,action:"Sign in to join"});
  assert.deepEqual(legacy(eventLynkCardModel({...base,mayHost:false,isOpening:true,guest},now)),{...LEGACY_GUEST,action:"Opening Lynk…",disabled:true});
 }
});

// ── A ticketed Sneaky Lynk event.

const START="2026-12-05T01:00:00.000Z";
const at=(iso:string)=>Date.parse(iso);
const ctx: EventLynkGuestContext = {hasTicket:false,ticketUnknown:false,startsAt:START,startLabel:"Fri, Dec 4, 8:00 PM EST",live:false,ended:false,cancelled:false,hostNoShow:false};
const guestCard=(guest:Partial<EventLynkGuestContext>={},props:Partial<EventLynkCardProps>={},now=at("2026-12-04T22:55:00Z"))=>
 eventLynkCardModel({...base,mayHost:false,...props,guest:{...ctx,...guest}},now);
const words=(m:ReturnType<typeof eventLynkCardModel>)=>[m.badge,m.title,m.when,m.description,m.action,m.secondaryAction,m.guidance].filter(Boolean).join("\n");

test("no ticket: the one primary action buys a ticket on this event page, before and during the event",()=>{
 const before=guestCard();
 assert.equal(before.guestState,"buy");
 assert.deepEqual([before.action,before.actionKind,before.disabled],["Get a ticket","buy",false]);
 assert.equal(before.badge,"Ticket required");
 assert.equal(before.title,"Starts in 2 h 5 min");
 assert.equal(before.when,"Starts Fri, Dec 4, 8:00 PM EST");
 assert.match(before.description,/Get a ticket to join\. Each ticket is a seat/);
 assert.match(before.guidance ?? "",/You pay through this event\. You don’t need a Sneaky Lynk subscription\./);
 assert.equal(before.secondaryAction,null);

 const during=guestCard({live:true},{},at("2026-12-05T01:20:00Z"));
 assert.equal(during.guestState,"buy");
 assert.deepEqual([during.badge,during.title,during.liveBadge],["Live now","The Lynk is live",true]);
 assert.deepEqual([during.action,during.actionKind,during.disabled],["Get a ticket","buy",false]);
 assert.match(during.description,/Get a ticket to join now/);
 assert.equal(during.when,null);

 // Opening the Lynk elsewhere must not lock the way to buy.
 assert.equal(guestCard({},{isOpening:true}).actionKind,"buy");
});

test("signed out: buying stays primary and a ticket holder is offered sign-in",()=>{
 const m=guestCard({hasTicket:true},{signedIn:false});
 assert.equal(m.guestState,"buy");
 assert.deepEqual([m.action,m.actionKind,m.secondaryAction],["Get a ticket","buy","Have a ticket? Sign in"]);
 assert.doesNotMatch(words(m),/Members only|Sign in to join/);
});

test("ticket held, before start: a countdown from startsAt, the start time and the waiting room",()=>{
 const m=guestCard({hasTicket:true});
 assert.equal(m.guestState,"upcoming");
 assert.equal(m.badge,"You have a ticket");
 assert.equal(m.title,"Starts in 2 h 5 min");
 assert.equal(m.when,"Starts Fri, Dec 4, 8:00 PM EST");
 assert.deepEqual([m.action,m.actionKind,m.disabled],["Enter the waiting room","open",false]);
 assert.match(m.description,/^Your ticket is your seat\./);
 assert.match(m.guidance ?? "",/If the host doesn’t start within 15 minutes of the start time, the event is cancelled and your ticket is refunded automatically\./);
 assert.doesNotMatch(words(m),/available space|Get a ticket/);
 assert.deepEqual([guestCard({hasTicket:true},{isOpening:true}).action,guestCard({hasTicket:true},{isOpening:true}).disabled],["Opening Lynk…",true]);
});

test("the countdown is worded from a coarse clock and never claims the room is open",()=>{
 const title=(now:string)=>guestCard({hasTicket:true},{},at(now)).title;
 assert.equal(title("2026-11-25T01:00:00Z"),"Starts in 10 days");
 assert.equal(title("2026-12-02T22:00:00Z"),"Starts in 2 days 3 h");
 assert.equal(title("2026-12-04T01:00:00Z"),"Starts in 1 day");
 assert.equal(title("2026-12-04T23:00:00Z"),"Starts in 2 h");
 assert.equal(title("2026-12-05T00:15:00Z"),"Starts in 45 min");
 assert.equal(title("2026-12-05T00:59:00Z"),"Starts in 1 min");
 assert.equal(title("2026-12-05T00:59:30Z"),"Starts in under a minute");
 // Past the start the clock opens nothing: only the server's live answer does.
 for(const now of ["2026-12-05T01:00:00Z","2026-12-05T01:10:00Z"]) {
  const m=guestCard({hasTicket:true},{},at(now));
  assert.deepEqual([m.guestState,m.title,m.action,m.liveBadge],["upcoming","Waiting for the host to start","Enter the waiting room",false]);
 }
 // No clock (server render) or no start time: no countdown and no waiting claim.
 assert.equal(guestCard({hasTicket:true},{},0).title,"Event Lynk");
 const unknown=guestCard({hasTicket:true,startsAt:null,startLabel:null});
 assert.deepEqual([unknown.title,unknown.when,unknown.action],["Event Lynk",null,"Enter the waiting room"]);
});

test("ticket held, live: Live now and Join",()=>{
 const m=guestCard({hasTicket:true,live:true},{},at("2026-12-05T01:05:00Z"));
 assert.equal(m.guestState,"live");
 assert.deepEqual([m.badge,m.liveBadge,m.title],["Live now",true,"The Lynk is live"]);
 assert.deepEqual([m.action,m.actionKind,m.disabled],["Join","open",false]);
 assert.equal(m.when,null);
 assert.doesNotMatch(words(m),/Get a ticket|waiting room|available space/);
 // A host who starts early is live before the start time too.
 assert.equal(guestCard({hasTicket:true,live:true}).action,"Join");
});

test("ticket ownership still loading: no buy action is shown to someone who may hold a ticket",()=>{
 const m=guestCard({ticketUnknown:true});
 assert.equal(m.guestState,"checking");
 assert.deepEqual([m.action,m.actionKind,m.disabled,m.loading],["Checking your ticket…","none",true,true]);
 assert.doesNotMatch(words(m),/Get a ticket/);
});

test("ended and cancelled are plain statements with nothing to press",()=>{
 const ended=guestCard({ended:true,hasTicket:true,live:true});
 assert.deepEqual([ended.guestState,ended.badge,ended.title,ended.description],["ended","Lynk ended","This Lynk has ended","The event is over."]);
 const cancelled=guestCard({cancelled:true,hasTicket:true});
 assert.deepEqual([cancelled.guestState,cancelled.badge,cancelled.title,cancelled.description],["cancelled","Event cancelled","This event was cancelled","This Lynk won’t open."]);
 assert.doesNotMatch(words(cancelled),/refund/i);
 for(const m of [ended,cancelled]) assert.deepEqual([m.action,m.actionKind,m.secondaryAction,m.guidance,m.showGuidance,m.when,m.liveBadge],[null,"none",null,null,false,null,false]);
});

test("a host no-show says why and that tickets are refunded automatically",()=>{
 const holder=guestCard({cancelled:true,hostNoShow:true,hasTicket:true});
 assert.equal(holder.guestState,"no_show");
 assert.equal(holder.title,"The host didn’t start this Lynk");
 assert.equal(holder.description,"The host didn’t start within 15 minutes of the start time, so the event was cancelled. Your ticket is refunded automatically.");
 assert.deepEqual([holder.action,holder.actionKind],[null,"none"]);
 const other=guestCard({cancelled:true,hostNoShow:true},{signedIn:false});
 assert.match(other.description,/Tickets are refunded automatically\.$/);
 // The reason alone does not cancel anything.
 assert.equal(guestCard({hostNoShow:true,hasTicket:true}).guestState,"upcoming");
});

test("guest copy is plain: no exclamation marks, and every state names itself in words",()=>{
 const states=[guestCard(),guestCard({live:true}),guestCard({hasTicket:true}),guestCard({hasTicket:true,live:true}),guestCard({ticketUnknown:true}),
  guestCard({ended:true}),guestCard({cancelled:true}),guestCard({cancelled:true,hostNoShow:true}),guestCard({},{signedIn:false})];
 for(const m of states){assert.doesNotMatch(words(m),/!/);assert.ok(m.badge.length>0&&m.title.length>0&&m.description.length>0);}
 assert.deepEqual([...new Set(states.map(m=>m.guestState))].sort(),["buy","cancelled","checking","ended","live","no_show","upcoming"]);
});

test("a host never gets the guest card, even when the page passes guest context",()=>{
 const m=eventLynkCardModel({...base,guest:{...ctx,hasTicket:false}},at("2026-12-04T22:55:00Z"));
 assert.deepEqual([m.host,m.guestState,m.action,m.actionKind,m.badge],[true,null,"Start event Lynk","open","Host access"]);
});

test("failed ticket lookup offers a retry and preserves an already verified ticket", () => {
  const failed = guestCard({ticketLookupFailed: true});
  assert.deepEqual([failed.guestState, failed.actionKind, failed.disabled], ["ticket_error", "retry", false]);
  assert.equal(guestCard({ticketLookupFailed: true, ticketUnknown: true}).guestState, "checking");
  assert.equal(guestCard({ticketLookupFailed: true, hasTicket: true, live: true}).actionKind, "open");
  assert.equal(guestCard({ticketLookupFailed: true, cancelled: true}).actionKind, "none");
});
