const assert=require("node:assert/strict"),{createServer}=require("node:http"),{once}=require("node:events"),{pathToFileURL}=require("node:url");
const load=p=>import(pathToFileURL(require.resolve(p,{paths:[process.env.LYNK_SDK_DEPS||process.cwd()]})).href);
const wait=async(predicate,label)=>{const end=Date.now()+3000;while(!predicate()){if(Date.now()>end)throw Error(label);await new Promise(r=>setTimeout(r,10));}};
const withTimeout=(p,label)=>{let t;return Promise.race([p,new Promise((_,r)=>{t=setTimeout(()=>r(Error(label)),3000);})]).finally(()=>clearTimeout(t));};
(async()=>{
const {retryWebRelay}=await import(process.env.RELAY_TEST_HELPER || pathToFileURL(require("node:path").resolve("packages/app/lib/lynk/web-relay-recovery.ts")).href);
const wsPackage=require("ws");const WebSocketServer=wsPackage.WebSocketServer??wsPackage.Server;const net=await load("@moq/net"),Qmux=(await load("@moq/qmux")).default;
globalThis.WebTransport=undefined;
const server=createServer();const sockets=new WebSocketServer({noServer:true,handleProtocols:p=>new Set(p).has("qmux-01")?"qmux-01":false});
let openForGuests=false;let rejects=0;
server.on("upgrade",(req,socket,head)=>{
 if (req.url==="/guest" && !openForGuests){rejects++;socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");return;}
 sockets.handleUpgrade(req,socket,head,ws=>sockets.emit("connection",ws,req));
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const root=new URL("http://127.0.0.1:"+server.address().port);
const origin=new net.Origin.Producer(), sessions=new Set();
sockets.on("connection",(ws,req)=>{
 const transport=Qmux.accept(ws);
 void net.Connection.accept({transport,url:new URL(req.url,root),publish:origin.consume(),consume:origin}).then(c=>sessions.add(c),e=>{console.error('accept error',e);transport.close()});
});
const mk=path=>new net.Connection({url:new URL(path,root),share:false,linger:net.Time.Milli.zero,delay:{initial:net.Time.Milli(20),max:net.Time.Milli(20),timeout:net.Time.Milli(70)}});
const host=mk("/host"),firstGuest=mk("/guest-first"),guest=mk("/guest");let refreshes=0;
try{
 await wait(()=>host.status.peek()==="connected" && firstGuest.status.peek()==="connected","first join over WebSocket didn't complete");
 assert.equal(host.transport.peek(),"websocket");assert.equal(firstGuest.transport.peek(),"websocket");
 await wait(()=>!!guest.error.peek(),"failed guest didn't surface relay error");
 assert.ok(rejects>=2);assert.equal(guest.status.peek(),"disconnected");
 const before=host.origin.peek();
 assert.equal(retryWebRelay(()=>host,async()=>{refreshes++}),false);
 openForGuests=true;
 assert.equal(retryWebRelay(()=>guest,async()=>{refreshes++}),true);
 await wait(()=>guest.status.peek()==="connected","guest retry didn't establish WebSocket");
 assert.equal(guest.transport.peek(),"websocket");assert.equal(host.origin.peek(),before);assert.equal(refreshes,0);
 await new Promise(r=>setTimeout(r,160));
 assert.equal(host.status.peek(),"connected");
 assert.equal(firstGuest.status.peek(),"connected");
 assert.equal(guest.status.peek(),"connected");
 console.log("PASS: host and guest first connection on real QMux WebSocket; a refused third connection recovered without disturbing either healthy peer.");
}finally{host.close();firstGuest.close();guest.close();for(const s of sessions)s.close();origin.close();for(const ws of sockets.clients)ws.terminate();sockets.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});