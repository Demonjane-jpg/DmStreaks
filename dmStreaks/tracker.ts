// SPDX-License-Identifier: GPL-3.0-or-later
import * as DataStore from "@api/DataStore";
import { CallStore, Constants, MessageStore, RestAPI, UserStore, VoiceStateStore } from "@webpack/common";

import { activity, type Activity, advance, DAY, replay, type Run } from "./engine";

export const icons = { fire: "🔥", heart: "❤️", skull: "💀" };
export type Icon = keyof typeof icons;
type Preference = { peer: string; visible: boolean; icon: Icon; };
type History = { events: Map<string, Activity>; complete: boolean; newest?: string; before?: string; verified?: boolean; };
type Entry = Preference & History & { run: Run; latest?: number; live?: number; checking?: boolean; failed?: boolean; retry?: boolean; };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let account = "";
let generation = 0;
let ready = false;
let revision = 0;
let activeReads = 0;
let cooldownUntil = 0;
const waiting: (() => void)[] = [];
let timer: number;
const saves = new Map<string, number>();
const key = (id = "") => "dmStreaks:v1:" + account + ":" + id;
const current = () => UserStore.getCurrentUser()?.id;
export const getEntry = (id: string) => account === current() ? entries.get(id) : undefined;
export const snapshot = () => revision;
export function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}
function notify() {
    revision++;
    listeners.forEach(fn => fn());
}

function save(id: string, item: Entry) {
    const { events, newest, complete, before, verified } = item;
    DataStore.set(key(id), { events, newest, complete, before, verified }).catch(console.error);
}

function changed(id: string, item: Entry, fresh?: Activity) {
    if (fresh?.sender && item.latest != null && fresh.at > item.latest && fresh.at <= Date.now()) {
        advance(item.run, fresh);
        item.latest = fresh.at;
    } else {
        const list = [...item.events.values()];
        if (item.live != null && !list.some(e => !e.sender && e.end == null))
            list.push({ id: "live", at: item.live });
        item.run = replay(list, Date.now());
        item.latest = list.reduce((max, e) => Math.max(max, e.at), 0);
    }
    notify();
    if (!saves.has(id)) saves.set(id, window.setTimeout(() => {
        saves.delete(id);
        save(id, item);
    }, item.checking ? 8000 : 1500));
}

function create(pref: Preference): Entry {
    return { ...pref, events: new Map(), complete: false, run: {} };
}

function ingest(item: Entry, message: any) {
    const event = activity(message, account, item.peer);
    if (!event) return false;
    const prior = item.events.get(event.id);
    if (prior?.end != null && event.end == null) return false;
    item.events.set(event.id, event);
    if (event.end != null && item.live != null && event.end >= item.live) item.live = undefined;
    return true;
}

export function receive(message: any) {
    const id = message?.channel_id;
    const item = getEntry(id);
    if (!item) return;
    if (ingest(item, message)) changed(id, item, item.events.get(message.id));
    else if (message.call && !message.call.participants) void sync(id);
}

export function remove(id: string, messageId: string) {
    const item = getEntry(id);
    if (item?.events.delete(messageId)) changed(id, item);
}

export function callEnded(id: string) {
    const item = getEntry(id);
    if (!item) return;
    item.live = undefined;
    const epoch = generation;
    // CALL_DELETE can arrive before Discord updates the call message.
    window.setTimeout(() => {
        if (generation === epoch && item.run.last === Infinity) void sync(id);
    }, 2500);
}

// One cursor chain per DM. Let Discord's REST client pace its own rate-limit buckets.
async function page(id: string, query: Record<string, unknown>, epoch: number) {
    if (activeReads >= 3) await new Promise<void>(resolve => waiting.push(resolve));
    else activeReads++;
    try {
        for (let attempt = 0; ; attempt++) {
            while (Date.now() < cooldownUntil)
                await new Promise(resolve => setTimeout(resolve, cooldownUntil - Date.now()));
            if (epoch !== generation || account !== current()) throw Error("Account changed");
            try {
                const result = await RestAPI.get({ url: Constants.Endpoints.MESSAGES(id), query, retries: 1 });
                if (!Array.isArray(result.body) || epoch !== generation || account !== current()) throw Error("History unavailable");
                return result.body;
            } catch (error) {
                const response = error as { status?: number; body?: { retry_after?: number; }; };
                if (response?.status !== 429) throw error;
                const seconds = Number(response.body?.retry_after) || 5;
                cooldownUntil = Math.max(cooldownUntil, Date.now() + Math.ceil(seconds * 1000) + 100);
                if (attempt >= 3) throw error;
            }
        }
    } finally {
        const next = waiting.shift();
        if (next) next();
        else activeReads--;
    }
}

// A cached view is provisional. Never write it to the history cursor or
// assume that Discord's in-memory message list covers the full conversation.
function preview(id: string, item: Entry) {
    const cache = MessageStore?.getMessages(id);
    if (!cache?.ready || cache.hasMoreAfter || !Array.isArray(cache._array)) return;
    const events: Activity[] = [];
    for (const message of cache._array.slice(-200)) {
        const event = activity(message, account, item.peer);
        if (event && (event.sender || event.end != null)) events.push(event);
    }
    item.run = replay(events, Date.now());
}

function foundBoundary(item: Entry) {
    const events = [...item.events.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    let last = 0;
    let cut = 0;
    let priorCall = false;
    const run: Run = {};
    for (const event of events) {
        // A call starting on an unread page can span a silent day. Only
        // stop early if a previous completed DM call rules that out.
        if (priorCall && event.at >= last + DAY) cut = event.at;
        if (!event.sender && event.end != null) priorCall = true;
        last = Math.max(last, event.sender ? event.at : event.end ?? Infinity);
        advance(run, event);
    }
    // A one-sided message after a gap does not replace the last broken streak.
    if (!cut || cut > (run.start ?? 0)) return false;
    item.complete = true;
    item.verified = true;
    item.before = undefined;
    return true;
}

async function sync(id: string, backfill = false) {
    const item = getEntry(id);
    if (!item) return;
    if (item.checking) { if (!backfill) item.retry = true; return; }
    const epoch = generation;
    item.checking = true;
    item.failed = false;
    notify();
    try {
        const old = item.newest;
        let before: string | undefined;
        let newest: string | undefined;
        let older = false;
        let edge: number | undefined;
        let progress = 0;
        const open = new Set([...item.events.values()].filter(e => !e.sender && !e.end).map(e => e.id));
        let possibleGap = false;
        for (let i = 0; ; i++) {
            const rows = await page(id, before ? { limit: 100, before } : { limit: 100 }, epoch);
            newest ??= rows[0]?.id;
            let priorCall = false;
            for (const row of rows) {
                if (ingest(item, row)) {
                    const e = item.events.get(row.id)!;
                    if (edge != null && edge >= (e.sender ? e.at : e.end ?? Infinity) + DAY) possibleGap = true;
                    if (possibleGap && e.end != null) priorCall = true;
                    edge = e.at;
                }
                open.delete(row.id);
            }
            if (priorCall && !open.size && (!old || older) && foundBoundary(item)) break;
            if (rows.length < 100) {
                item.complete = true;
                item.verified = true;
                item.before = undefined;
                break;
            }
            const tail = rows[rows.length - 1].id;
            if (before && BigInt(tail) >= BigInt(before)) throw Error("History cursor did not advance");
            if (!older && old && BigInt(tail) <= BigInt(old)) {
                item.newest = newest;
                if (!backfill || item.complete || !item.before) break;
                older = true;
                before = item.before;
                edge = Number(BigInt(before) >> 22n) + 1420070400000;
            } else {
                before = tail;
                if (!old || older) {
                    item.newest = newest;
                    item.before = tail;
                }
            }
            // Paint the first result right away and coalesce subsequent renders.
            if (!i || Date.now() - progress > Math.min(2000, 250 + item.events.size / 50)) {
                changed(id, item);
                progress = Date.now();
            }
        }
        for (const messageId of open) {
            const rows = await page(id, { around: messageId, limit: 1 }, epoch);
            const row = rows.find(m => m.id === messageId);
            if (row) ingest(item, row);
            else item.events.delete(messageId);
        }
        item.newest = newest;
        for (const event of item.events.values()) {
            if (!event.sender && event.end == null && !item.live && !CallStore?.isCallActive(id, event.id)) {
                // An incomplete historical call record must not protect a streak forever.
                event.end = event.at;
                item.failed = true;
            }
        }
    } catch {
        item.failed = true;
    } finally {
        if (epoch === generation && account === current()) {
            item.checking = false;
            changed(id, item);
            if (item.retry) {
                item.retry = false;
                void sync(id);
            }
        }
    }
}

export function voice() {
    if (!ready || account !== current()) return;
    for (const [id, item] of entries) {
        const ids = Object.values(VoiceStateStore.getVoiceStatesForChannel(id) ?? {}).map(s => s.userId);
        const connected = ids.includes(account) && ids.includes(item.peer);
        if (connected === (item.live != null)) continue;
        const messageId = CallStore?.getMessageId(id);
        item.live = connected ? Date.now() : undefined;
        if (connected && messageId) ingest(item, { id: messageId, call: { participants: [account, item.peer] } });
        changed(id, item);
        if (!connected) void sync(id);
    }
}

export function configure(id: string, peer: string, change: Partial<Preference>) {
    if (!ready || account !== current()) return;
    const prior = entries.get(id);
    const item = prior ?? create({ peer, visible: true, icon: "fire" });
    Object.assign(item, change);
    entries.set(id, item);
    const prefs = Array.from(entries, ([channel, { peer, visible, icon }]) => [channel, { peer, visible, icon }]);
    DataStore.set(key(), prefs).catch(console.error);
    if (!prior) preview(id, item);
    notify();
    if (!prior || (change.visible && !item.checking && (!item.complete || item.failed))) void sync(id, true);
    voice();
}

export function stop() {
    generation++;
    ready = false;
    window.clearInterval(timer);
    for (const [id, handle] of saves) {
        window.clearTimeout(handle);
        save(id, entries.get(id)!);
    }
    saves.clear();
    entries.clear();
    account = "";
    notify();
}

export async function connect() {
    const me = current();
    if (me && me === account) {
        if (ready) entries.forEach((_, id) => void sync(id, true));
        return;
    }
    stop();
    if (!me) return;
    account = me;
    const epoch = generation;
    const prefs = await DataStore.get<[string, Preference][]>(key()) ?? [];
    if (epoch !== generation) return;
    await Promise.all(prefs.map(async ([id, pref]) => {
        const history = await DataStore.get<History>(key(id));
        if (epoch !== generation) return;
        const item = Object.assign(create(pref), history);
        // The previous scanner could mark a partial cache complete at a gap
        // crossed by an older call. Resume from the oldest retained record.
        if (item.complete && !item.verified && item.events.size) {
            item.complete = false;
            for (const key of item.events.keys())
                if (!item.before || BigInt(key) < BigInt(item.before)) item.before = key;
        }
        entries.set(id, item);
        item.run = replay(item.events.values(), Date.now());
        if (!item.run.start) preview(id, item);
        notify();
    }));
    if (epoch !== generation || current() !== account) return;
    ready = true;
    voice();
    entries.forEach((_, id) => void sync(id, true));
    notify();
    let last = Date.now();
    timer = window.setInterval(() => {
        const now = Date.now();
        if (current() !== account) { void connect(); return; }
        if (now - last > 60000) {
            voice();
            entries.forEach((_, id) => void sync(id));
        }
        last = now;
        notify();
    }, 10000);
}
