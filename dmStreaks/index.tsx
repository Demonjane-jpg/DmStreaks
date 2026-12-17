/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import "./style.css";

import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import definePlugin from "@utils/types";
import { Menu, React } from "@webpack/common";

import { badge } from "./engine";
import { callEnded, configure, connect, getEntry, Icon, icons, receive, remove, snapshot, stop, subscribe, voice } from "./tracker";

const menu: NavContextMenuPatchCallback = (children, { channel }) => {
    if (channel?.type !== 1) return;
    const peer = channel.getRecipientId();
    const id = channel.id;
    const group = findGroupChildrenByChildId("close-dm", children);
    if (!group || !peer) return;
    const item = getEntry(id);
    const apps = findGroupChildrenByChildId("apps", children);
    const target = apps ?? group;
    const position = target.findIndex(c => c?.props?.id === (apps ? "apps" : "close-dm"));
    target.splice(position + 1, 0,
        <Menu.MenuItem id="dm-streak" label="Streak">
            <Menu.MenuCheckboxItem id="dm-streak-visible" label="Enable Streak"
                checked={!!item?.visible} action={() => configure(id, peer, { visible: !item?.visible })} />
            <Menu.MenuItem id="dm-streak-icons" label="Icon" disabled={!item}>
                {(Object.keys(icons) as Icon[]).map(icon =>
                    <Menu.MenuRadioItem key={icon} id={"dm-streak-" + icon} group="dm-streak-icon"
                        label={icons[icon]} checked={(item?.icon ?? "fire") === icon}
                        action={() => configure(id, peer, { icon })} />
                )}
            </Menu.MenuItem>
        </Menu.MenuItem>
    );
};

function Glyph({ icon }: { icon: Icon | "clock"; }) {
    return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor">
        {icon === "heart" && <path d="M12 21.6 3 13C-3 6 6-1 12 5.8 18-1 27 6 21 13Z" />}
        {icon === "fire" && <>
            <path d="M10 1C12 8 4 9 4 15a8 8 0 1 0 16 0c0-4-1-6-3-8 0 2-1 3-2 4 1-5-2-8-5-10Z" />
            <path fill="#fff3bd" d="M12 12c1 3-3.5 4-3.5 7a3.5 3.5 0 0 0 7 0c0-3-2-5-3.5-7Z" />
        </>}
        {icon === "skull" && <>
            <path d="M2 11a10 9 0 1 1 20 0q0 6-5 7v4H7v-4q-5-1-5-7" />
            <g className="dms-eyes"><circle cx="8" cy="12" r="3" /><circle cx="16" cy="12" r="3" /></g>
            <path stroke="#302b39" d="M10 19v3m4-3v3m-3-5 1-2 1 2" />
        </>}
        {icon === "clock" && <g stroke="currentColor" strokeWidth="2.3" fill="none" strokeLinecap="round">
            <circle cx="12" cy="12" r="9.5" /><path d="M12 6v6l4 2" />
        </g>}
    </svg>;
}

function Badge({ id }: { id: string; }) {
    React.useSyncExternalStore(subscribe, snapshot);
    const entry = getEntry(id);
    if (!entry?.visible) return null;
    const result = badge(entry.run, Date.now());
    const date = (time: number) => new Date(time).toLocaleString();
    const through = entry.before && date(Number(BigInt(entry.before) >> 22n) + 1420070400000);
    const status = entry.failed ? "History incomplete" : entry.checking
        ? through ? "Checking history back to " + through : "Checking history"
        : "Waiting for a mutual exchange";
    if (!result)
        return <span className="dm-streak" title={status}>{entry.checking ? "…" : entry.failed ? "?" : "—"}</span>;
    const { days, remaining, state, level } = result;
    const icon = state === "warning" ? "clock" : entry.icon;
    const count = String(days) + (entry.complete && !entry.failed ? "" : "+");
    const minutes = Math.ceil(remaining / 60000);
    const detail = state === "broken" ? "Streak ended" : remaining === Infinity ? "In a call"
        : Math.floor(minutes / 60) + "h " + minutes % 60 + "m left";
    const label = count + (count === "1" ? " day" : " days") + " · " + detail
        + (entry.run.start ? "\nStreak started " + date(entry.run.start) : "")
        + (entry.run.previousEnd ? "\nPrevious streak expired " + date(entry.run.previousEnd) : "")
        + (entry.failed || entry.checking ? "\n" + status : "");
    return <span className={"dm-streak " + state} data-icon={icon} data-level={level} title={label} aria-label={label}>
        <Glyph icon={icon} />{count}
    </span>;
}

export default definePlugin({
    name: "DmStreaks",
    enabledByDefault: true,
    description: "Track mutual messages and private calls. Right-click a DM to enable its streak.",
    authors: [{ name: "Local", id: 0n }],
    contextMenus: { "user-context": menu },
    renderMemberListDecorator({ type, channel }) {
        return type === "dm" && channel?.type === 1 ? <Badge id={channel.id} /> : null;
    },
    start() { void connect(); },
    stop,
    flux: {
        CONNECTION_OPEN() { void connect(); },
        CONNECTION_RESUMED() { void connect(); },
        LOGOUT: stop,
        CALL_DELETE({ channelId }) { queueMicrotask(() => callEnded(channelId)); },
        MESSAGE_CREATE({ message }) { receive(message); },
        MESSAGE_UPDATE({ message }) { receive(message); },
        MESSAGE_DELETE({ channelId, id }) { remove(channelId, id); },
        VOICE_STATE_UPDATES() { queueMicrotask(voice); }
    }
});
