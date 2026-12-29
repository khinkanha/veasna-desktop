// The question about own devices that wait for older group messages (PROTOCOL §7.2.3), and the one
// time the devices of the account are shown after the update. The engine decides when to ask
// (`groups_ask`) and remembers whom it asked about, so the question is one, comes back after a
// restart or a lost event, and goes away when it was answered here or on another device.
import { createSignal } from "solid-js";
import { api, type CoreEvent, type OwnDevice, type WaitingDevice } from "../api";

/** Whom the question is about: the engine asked, and there is no answer yet. */
export function openQuestion(waiting: WaitingDevice[]): string[] {
  return waiting.filter((d) => d.asked && !d.not_now).map((d) => d.id);
}

const ABOUT_DEVICES: CoreEvent["kind"][] = ["groups_ask", "groups_answered", "groups_wait", "devices", "refresh"];

export type GroupsQuestion = ReturnType<typeof createGroupsQuestion>;

export function createGroupsQuestion() {
  const [waiting, setWaiting] = createSignal<WaitingDevice[]>([]);
  const [devices, setDevices] = createSignal<OwnDevice[]>([]);
  const [groupsWait, setGroupsWait] = createSignal(false);
  const [checking, setChecking] = createSignal(false);
  let turn = 0;

  /** Reads what the engine knows now. Of two reads at once, the later one counts. */
  const read = async () => {
    const mine = ++turn;
    const [wait, all, own] = await Promise.all([api.devicesWaitingForGroups(), api.ownDevices(), api.groupsWait()]);
    if (mine === turn) {
      setWaiting(wait);
      setDevices(all);
      setGroupsWait(own);
    }
    return all;
  };

  const checked = async () => {
    await api.devicesChecked();
    setChecking(false);
  };

  return {
    /** The devices to ask about now, all in one question. Empty: no question. */
    asking: () => {
      const ids = openQuestion(waiting());
      return devices().filter((d) => !d.this && ids.includes(d.id));
    },
    /** The account's devices, to look through once after the update. Empty: nothing to show. */
    toCheck: () => (checking() && devices().some((d) => !d.this) ? devices() : []),
    /** The older group messages of this computer wait for a tap on another device. */
    groupsWait,
    read,
    /** The window opened. */
    start: async () => {
      const all = await read();
      if (!(await api.devicesCheckDue())) return;
      // With no other device there is nothing to look through, now or later.
      if (all.some((d) => !d.this)) setChecking(true);
      else await api.devicesChecked();
    },
    onEvent: async (e: CoreEvent) => {
      if (ABOUT_DEVICES.includes(e.kind)) await read();
    },
    approve: async (ids: string[]) => {
      await api.approveDevicesForGroups(ids);
      await read();
    },
    notNow: async (ids: string[]) => {
      await api.devicesNotNow(ids);
      await read();
    },
    /** The person looked through the devices: never again on this computer. */
    checked,
  };
}
