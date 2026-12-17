import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

const dir = "dmStreaks";
const now = Date.now();
const hour = 3600000;
const msg = (hours,i) => ({
    id: String(BigInt(Math.round(now - hours * hour) - 1420070400000) << 22n),
    type: 0, author:{id:i % 2 ? "me" : "peer"}
});
const rows = new Map(), stored = new Map();
let active=0, peak=0, requests=0, cached=[];
globalThis.window=globalThis;
globalThis.mock={
    get: async key=>structuredClone(stored.get(key)),
    set: async (key,value)=>stored.set(key,structuredClone(value)),
    UserStore:{getCurrentUser:()=>({id:"me"})},
    VoiceStateStore:{getVoiceStatesForChannel:()=>({})},
    MessageStore:{getMessages:()=>({ready:true,hasMoreAfter:false,_array:cached})},
    Constants:{Endpoints:{MESSAGES:id=>id}},
    CallStore:{isCallActive:()=>false},
    RestAPI:{get:async ({url,query})=>{
        active++; requests++; peak=Math.max(active,peak);
        await wait(40);
        active--;
        const data=rows.get(url);
        const from=query.before ? data.findIndex(m=>m.id===query.before)+1 : 0;
        return {body:data.slice(from,from+query.limit)};
    }}
};
registerHooks({resolve(name,ctx,next){
    if(name==="./engine") return {shortCircuit:true,url:new URL("./"+dir+"/engine.ts",import.meta.url).href};
    if(name.startsWith("@")) return {shortCircuit:true,url:"data:text/javascript,export const {get,set,Constants,RestAPI,UserStore,VoiceStateStore,CallStore,MessageStore}=globalThis.mock;"};
    return next(name,ctx);
}});
const t=await import("./"+dir+"/tracker.ts");
async function done(ids){
    const deadline=Date.now()+45000;
    while(ids.some(id=>t.getEntry(id)?.checking)){
        assert.ok(Date.now()<deadline);
        await wait(3);
    }
    ids.forEach(id=>assert.equal(t.getEntry(id).failed,false));
}
const enable=id=>t.configure(id,"peer",{visible:true});
test("1,999 messages at 40 ms per page",async ctx=>{
    ctx.after(t.stop);
    await t.connect();
    const data=Array.from({length:1999},(_,i)=>msg(i/4+1,i));
    rows.set("long",data);
    const start=performance.now();
    enable("long");
    await done(["long"]);
    console.log("20 pages:",Math.round(performance.now()-start),"ms");
    assert.equal(requests,20);
    assert.equal(t.getEntry("long").run.start,now-(1997/4+1)*hour);
    assert.equal(t.getEntry("long").complete,true);
});


test("preview cached messages immediately, then stop at the first confirmed gap",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    await t.connect();
    requests=0;
    cached=[msg(2,1),msg(1,0)];
    rows.set("gap",[...cached].reverse().concat(Array.from({length:500},(_,i)=>msg(30+i,i))));
    rows.get("gap")[50]={id:msg(78,0).id,call:{participants:["me","peer"],ended_timestamp:new Date(now-77*hour).toISOString()}};
    enable("gap");
    assert.equal(t.getEntry("gap").run.start,now-hour);
    assert.equal(requests,1);
    t.configure("gap","peer",{icon:"heart"});
    t.configure("gap","peer",{visible:false});
    t.configure("gap","peer",{visible:true});
    await done(["gap"]);
    assert.equal(requests,1);
    assert.equal(t.getEntry("gap").complete,true);
    assert.equal(t.getEntry("gap").events.size,100);
    cached=[];
});
test("parallel DMs respect the concurrency cap and preserve existing counts on reconnect",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    await t.connect();
    requests=peak=0;
    const ids=["1","2","3","4","5"];
    for (const id of ids) {
        rows.set(id,[msg(1,0),msg(2,1)]);
        enable(id);
    }
    await done(ids);
    assert.equal(peak,3);
    assert.equal(requests,5);
    t.stop();
    await t.connect();
    for(const id of ids) assert.equal(t.getEntry(id).run.start,now-hour);
    await done(ids);
    assert.equal(requests,10);
});
test("a one-sided message after a gap still loads the earlier broken streak",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    await t.connect();
    requests=0;
    rows.set("past",[msg(1,0),...Array.from({length:99},(_,i)=>msg(40+i/100,0)),msg(42,1)]);
    enable("past");
    await done(["past"]);
    assert.equal(requests,2);
    assert.equal(t.getEntry("past").run.start,now-40.98*hour);
});

test("resumes a 27-day legacy cache and counts through five months of mutual messages",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    requests=0;
    const data=Array.from({length:12000},(_,i)=>msg(i*.32+1,i));
    rows.set("long-dm",data);
    const events=new Map(data.slice(0,2000).map(m=>[m.id,{id:m.id,at:Number(BigInt(m.id)>>22n)+1420070400000,sender:m.author.id}]));
    stored.set("dmStreaks:v1:me:",[["long-dm",{peer:"peer",visible:true,icon:"heart"}]]);
    stored.set("dmStreaks:v1:me:long-dm",{events,newest:data[0].id,before:data[1999].id,complete:false});
    await t.connect();
    const days=()=>1+Math.floor((now-t.getEntry("long-dm").run.start)/(24*hour));
    assert.equal(days(),27);
    await done(["long-dm"]);
    assert.equal(days(),161);
    assert.equal(requests,102);
    assert.equal(t.getEntry("long-dm").complete,true);
    t.stop();
    await t.connect();
    assert.equal(days(),161);
    await done(["long-dm"]);
    assert.equal(requests,103);
});
test("a call starting on an older page protects an apparent 30-hour gap",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    await t.connect();
    requests=0;
    const data=Array.from({length:100},(_,i)=>msg(i<2?i+1:30+i/10,i));
    data.push({id:msg(41,0).id,call:{participants:["me","peer"],ended_timestamp:new Date(now-3*hour).toISOString()}});
    rows.set("bridge",data);
    enable("bridge");
    await done(["bridge"]);
    assert.equal(requests,2);
    assert.equal(t.getEntry("bridge").run.start,now-41*hour);
});

test("respects a rate-limit response and resumes the same page",async ctx=>{
    stored.clear();
    ctx.after(t.stop);
    await t.connect();
    rows.set("limited",[msg(1,0),msg(2,1)]);
    const original=mock.RestAPI.get;
    ctx.after(()=>{mock.RestAPI.get=original;});
    let attempts=0;
    mock.RestAPI.get=async args=>{
        if (++attempts===1) throw {status:429,body:{retry_after:0.05}};
        return original(args);
    };
    const start=performance.now();
    enable("limited");
    await done(["limited"]);
    assert.ok(performance.now()-start>=50);
    assert.equal(attempts,2);
    assert.equal(t.getEntry("limited").run.start,now-hour);
});
