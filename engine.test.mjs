import test from "node:test";
import assert from "node:assert/strict";
import { badge, activity, replay, DAY, levels } from "./dmStreaks/engine.ts";

const h = DAY / 24;
const start = Date.UTC(2026, 0, 1);
const at = hours => start + hours * h;
const id = hours => String(BigInt(at(hours) - 1420070400000) << 22n);
const msg = (hours, sender) => ({ id: id(hours), at: at(hours), sender });
const pair = [msg(-1, "a"), msg(0, "b")];
const call = (hours, end) => ({ id: id(hours), at: at(hours), end: end == null ? undefined : at(end) });
const view = (events, hours) => badge(replay(events, at(hours)), at(hours));
test("one-sided messages and old messages cannot start a streak", () => {
    assert.equal(view([msg(0,"a"), msg(1,"a")], 2), undefined);
    assert.equal(view([msg(0,"a"), msg(24,"b")], 24), undefined);
});
test("warning, exact expiry, frozen count and fresh restart", () => {
    assert.equal(view(pair, 19.9).state, "active");
    assert.equal(view(pair, 20).state, "warning");
    assert.equal(view(pair, 24).state, "broken");
    assert.equal(view(pair, 1000).days, 1);
    const renewed = [...pair, msg(40, "a"), msg(41, "b")];
    assert.equal(view(renewed, 42).remaining, 23*h);
    assert.equal(view(renewed, 42).days, 1);
});
test("exchange saves streak without moving daily boundary", () => {
    const events = [...pair, msg(21, "b"), msg(22, "a")];
    assert.equal(view(events, 21).state, "warning");
    assert.equal(view(events, 22).days, 1);
    assert.equal(view(events, 24).days, 2);
    assert.equal(view(events, 24).remaining, 22*h);
    assert.equal(view([...events, msg(23,"b")], 24).remaining, 22*h);
    assert.equal(view(events, 72).days, 2);
});
test("25h private call, then a full 24h from recorded end", () => {
    assert.equal(view([call(0)], 24).days, 2);
    assert.equal(view([call(0)], 25).remaining, Infinity);
    assert.equal(view([call(0,25)],25).remaining, DAY);
    assert.equal(view([call(0,25)],45).state,"warning");
    assert.equal(view([call(0,25)],49).state,"broken");
    assert.equal(view([...pair,call(21,48),msg(22,"a"),msg(23,"b")],48).remaining, DAY);
});
test("all milestones, no yearly cap", () => {
    levels.forEach((n,i) => {
        assert.equal(view([call(0)], (n-1)*24-.1).level,i);
        assert.equal(view([call(0)], (n-1)*24).level,i+1);
    });
    for (const n of [365,366,999,1000,2000]) assert.equal(view([call(0)],(n-1)*24).days,n);
});
test("mobile record replay is symmetric, ordered and excludes missed calls", () => {
    const rows = [
        {id:id(21), type:3, call:{participants:["a","b"], ended_timestamp:new Date(at(46)).toISOString()}},
        {id:id(-1), type:0, author:{id:"a"}},
        {id:id(0), type:19, author:{id:"b"}},
        {id:id(47), type:3, call:{participants:["b"]}},
        {id:id(48), type:6, author:{id:"b"}}
    ];
    const calc = (a,b) => view(rows.map(m => activity(m,a,b)).filter(Boolean), 50);
    assert.deepEqual(calc("a","b"), calc("b","a"));
    assert.equal(calc("a","b").days,3);
    assert.equal(calc("a","b").remaining,20*h);
});
