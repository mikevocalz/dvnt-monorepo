import { randomUUID } from 'node:crypto';
import { renderTicketEmbedWidget, type TicketEmbedDescriptor } from '@dvnt/app/lib/ticket-embed/widget';
import { ticketEmbedEndpoint, ticketEmbedHeaders } from '../../upstream';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const denied=(status:number)=>new Response('This event ticket embed is unavailable. Purchase tickets on the DVNT event page.',
    {status,headers:{'Content-Type':'text/plain','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});
  if(!UUID.test(id)) return denied(404);
  try {
    const response=await fetch(ticketEmbedEndpoint(),{method:'POST',headers:ticketEmbedHeaders(),
      body:JSON.stringify({action:'describe',embedId:id}),cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (response.status===409) {
      const gate=await response.json() as {code?: string; eventId?: number; checkoutUrl?: string; allowedOrigin?: string};
      if (gate.code!=='lynk_signin_required' || !Number.isSafeInteger(gate.eventId) || Number(gate.eventId)<=0 || !gate.allowedOrigin) return denied(503);
      const destination=`https://dvntapp.live/feed/events/${gate.eventId}`;
      const parent=new URL(gate.allowedOrigin);
      if (gate.checkoutUrl!==destination || parent.protocol!=='https:' || parent.origin!==gate.allowedOrigin) return denied(503);
      return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sneaky Lynk tickets</title><main><h1>Sneaky Lynk tickets</h1><p>Sign in on DVNT to get a ticket for this event.</p><a href="${destination}" target="_blank" rel="noopener noreferrer">Open event on DVNT</a></main></html>`,{
        headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':`default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${parent.origin}`,'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
    }
    if(!response.ok) return denied(response.status===404?404:503);
    const data=await response.json() as TicketEmbedDescriptor;
    if (data.webTicketContactVersion !== 1) return denied(503);
    const parent=new URL(data.allowedOrigin);
    if(parent.protocol!=='https:' || parent.origin!==data.allowedOrigin) return denied(503);
    const supplied=new URL(request.url).searchParams.get('channel');
    const channel=supplied && UUID.test(supplied)?supplied:randomUUID();
    return new Response(renderTicketEmbedWidget(data,channel),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':`default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src https: data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors ${parent.origin}`,
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
  } catch {return denied(503);}
}
