// SPDX-License-Identifier: GPL-3.0-or-later
export const DAY = 86400000;
export const levels = [7, 30, 60, 100, 200, 365];
export type Activity = { id: string; at: number; sender?: string; end?: number; };
export type Run = { start?: number; last?: number; pending?: Activity; previousEnd?: number; };

export function activity(m: any, me: string, peer: string): Activity | undefined {
    if (!/^\d{15,22}$/.test(m?.id)) return;
    const id = m.id;
    const at = Number(BigInt(id) >> 22n) + 1420070400000;
    if (m.call) {
        const ids = m.call.participants;
        if (!Array.isArray(ids) || !ids.includes(me) || !ids.includes(peer)) return;
        const stamp = m.call.ended_timestamp ?? m.call.endedTimestamp;
        const end = stamp == null ? undefined : new Date(stamp).getTime();
        if (end != null && !(end >= at)) return;
        return { id, at, end };
    }
    const sender = m.author?.id;
    if ((m.type === 0 || m.type === 19) && (sender === me || sender === peer))
        return { id, at, sender };
}

export function replay(events: Iterable<Activity>, now: number): Run {
    const run: Run = {};
    for (const e of Array.from(events).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
        if (e.at > now) break;
        advance(run, e);
    }
    return run;
}

export function advance(run: Run, e: Activity) {
    // A reply consumes the latest unanswered message. One message can't renew two exchanges.
    if (e.sender) {
        const p = run.pending;
        if (!p || p.sender === e.sender || e.at - p.at >= DAY) {
            run.pending = e;
            return;
        }
    }
    run.pending = undefined;
    if (run.last == null || e.at >= run.last + DAY) {
        if (run.last != null) run.previousEnd = run.last + DAY;
        run.start = e.at;
    }
    run.last = Math.max(run.last ?? 0, e.sender ? e.at : e.end ?? Infinity);
}

export function badge(run: Run, now: number) {
    if (run.start == null || run.last == null) return;
    const remaining = run.last + DAY - now;
    // A deadline exactly on a day boundary expires before the next day is awarded.
    const days = 1 + Math.floor((Math.min(now, run.last + DAY - 1) - run.start) / DAY);
    const state = remaining <= 0 ? "broken" : remaining <= DAY / 6 ? "warning" : "active";
    return { days, state, remaining, level: levels.filter(n => days >= n).length };
}
