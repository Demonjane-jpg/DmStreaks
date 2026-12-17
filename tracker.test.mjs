import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { badge, DAY } from "./dmStreaks/engine.ts";
const db = new Map();
let user = "a", rows = [], voiceIds = [], requests = 0;
const hour = DAY / 24;
const now = Date.now();
const stamp = n => now - n * hour;
const id = n => String(BigInt(stamp(n) - 1420070400000) << 22n);
const msg = (n, name) => ({channel_id:"dm", id:id(n), type:0, author:{id:name}, content:"do not store"});
const path = s => new URL(s, import.meta.url).href;
globalThis.window = globalThis;
globalThis.mocks = {
    get: async k => structuredClone(db.get(k)),
    set: async (k,v) => db.set(k, structuredClone(v)),
    Constants:{Endpoints:{MESSAGES:id=>id}},
    UserStore:{getCurrentUser:()=>({id:user})},
    RestAPI:{get: async ({query,url})=>{
        requests++;
        assert.equal(url,"dm");
        const body = rows.filter(m=>!query.before || BigInt(m.id)<BigInt(query.before)).slice(0,query.limit);
        return {body};
    }},
    CallStore:{getMessageId:()=>id(25)},
    VoiceStateStore:{getVoiceStatesForChannel:()=>voiceIds.map(userId=>({userId}))}
};
registerHooks({resolve(name,ctx,next){
    if (name === "./engine") return {shortCircuit:true,url:path("./dmStreaks/engine.ts")};
    if (name.startsWith("@")) return {shortCircuit:true,url:"data:text/javascript,export const {get,set,Constants,MessageStore,UserStore,RestAPI,CallStore,VoiceStateStore}=globalThis.mocks;"};
    return next(name,ctx);
}});
const t = await import("./dmStreaks/tracker.ts");
const entry = () => t.getEntry("dm");
const check = async () => {
    for(let i=0;i<500 && entry()?.checking;i++) await new Promise(r=>setTimeout(r,10));
    assert.equal(entry().checking,false);
    assert.equal(entry().failed,false);
};
test("opt-in, duplicate messages, independent icon, hidden tracking, mobile catch-up and account isolation",async ctx=>{
    ctx.after(t.stop);
    await t.connect();
    t.receive(msg(48,"a"));
    assert.equal(requests,0);
    rows=[msg(27,"b"),msg(28,"a")];
    t.configure("dm","b",{visible:true});
    await check();
    assert.equal(entry().icon,"fire");
    assert.equal(badge(entry().run,now).state,"broken");
    t.configure("dm","b",{visible:false,icon:"heart"});
    t.receive(msg(6,"a"));
    t.receive(msg(5,"b"));
    t.receive(msg(5,"b"));
    assert.equal(entry().events.size,4);
    assert.equal(badge(entry().run,now).days,2);
    t.stop();
    assert.ok(!JSON.stringify([...db.get("dmStreaks:v1:a:dm").events]).includes("do not store"));
    rows=[msg(1,"a"),msg(2,"b"),msg(5,"b"),msg(6,"a"),...rows];
    await t.connect();
    await check();
    assert.equal(entry().visible,false);
    assert.equal(entry().icon,"heart");
    assert.equal(entry().run.last,stamp(1));
    user="b";
    await t.connect();
    assert.equal(entry(),undefined);
    t.configure("dm","a",{visible:true});
    await check();
    assert.equal(entry().icon,"fire");
    assert.equal(entry().run.last,stamp(1));
    assert.equal(badge(entry().run,now).days,2);
});
test("live call protection and recorded call end replace the same event",async ctx=>{
    ctx.after(t.stop);
    rows=[];
    user="c";
    await t.connect();
    t.configure("dm","b",{visible:true});
    await check();
    voiceIds=["c","b"];
    t.voice();
    assert.equal(entry().run.last,Infinity);
    assert.equal(badge(entry().run,now).days,2);
    rows=[{id:id(25),channel_id:"dm",type:3,call:{participants:voiceIds,ended_timestamp:new Date(stamp(1)).toISOString()}}];
    voiceIds=[];
    t.voice();
    await check();
    assert.equal(entry().run.last,stamp(1));
    assert.equal(entry().events.size,1);
});

