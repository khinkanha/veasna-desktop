// The question before something is sent in a group from an unknown own device (PROTOCOL §7.2.4). The
// engine is replaced by a list of answers, so nothing leaves this test.
import { beforeEach, expect, it, vi } from "vitest";
import type { AskedDevice, GroupQuestion } from "../api";

const { engine, api } = vi.hoisted(() => {
  const engine = { groups: {} as Record<string, GroupQuestion | null> };
  const api = {
    groupQuestion: vi.fn(async (g: string) => engine.groups[g] ?? null),
    answerGroupDevice: vi.fn(async (id: string, yes: boolean) => {
      for (const [g, q] of Object.entries(engine.groups)) {
        if (!q) continue;
        if (yes && q.devices.some((d) => d.id === id)) engine.groups[g] = null;
        else engine.groups[g] = { ...q, devices: q.devices.map((d) => (d.id === id ? { ...d, said_no: true } : d)) };
      }
    }),
  };
  return { engine, api };
});
vi.mock("../api", () => ({ api, errorText: (e: unknown) => String(e) }));

import { createFirstWriting } from "./firstWriting";

const device = (id: string, over: Partial<AskedDevice> = {}): AskedDevice => ({
  id,
  name: id.toUpperCase(),
  kind: "android",
  added_ms: 0,
  removed: false,
  said_no: false,
  ...over,
});
const asks = (...devices: AskedDevice[]): GroupQuestion => ({
  devices,
  disagree: devices.length > 1,
  changed: false,
  waits: false,
});
const openDevices = vi.fn();
const make = () => createFirstWriting(openDevices);

beforeEach(() => {
  vi.clearAllMocks();
  engine.groups = {};
});

it("lets everything through when there is no question", async () => {
  const first = make();
  const act = vi.fn();
  await first.look("g");
  await first.before("g", "a", act);
  expect(act).toHaveBeenCalledTimes(1);
  expect(first.device()).toBeUndefined();
});

it("holds each thing once, and one yes settles the other groups of the device too", async () => {
  engine.groups = { g: asks(device("a")), h: asks(device("a")) };
  const first = make();
  await first.look("g");
  expect(first.device()).toBeUndefined();
  const [message, reaction] = [vi.fn(), vi.fn()];
  await first.before("g", "message", message);
  await first.before("g", "message", message);
  await first.before("g", "reaction", reaction);
  expect(first.device()?.id).toBe("a");
  expect(message).not.toHaveBeenCalled();
  await first.answer(true);
  expect(message).toHaveBeenCalledTimes(1);
  expect(reaction).toHaveBeenCalledTimes(1);
  await first.before("h", "message", message);
  expect(message).toHaveBeenCalledTimes(2);
  expect(openDevices).not.toHaveBeenCalled();
});

it("asks about each device, and opens the removal after a no", async () => {
  engine.groups = { g: asks(device("a"), device("b")) };
  const first = make();
  const act = vi.fn();
  await first.before("g", "message", act);
  await first.answer(false);
  expect(openDevices).toHaveBeenCalledWith("a");
  expect(first.device()?.id).toBe("b");
  await first.answer(false);
  expect(first.device()).toBeUndefined();
  expect(first.closed()).toBe(true);
  expect(act).not.toHaveBeenCalled();
  // Later a yes after all.
  first.askAgain("b");
  expect(first.closed()).toBe(false);
  await first.answer(true);
  expect(act).toHaveBeenCalledTimes(1);
});

it("doesn't open the removal of a device that is removed already", async () => {
  engine.groups = { g: asks(device("a", { removed: true })) };
  const first = make();
  await first.before("g", "message", vi.fn());
  await first.answer(false);
  expect(openDevices).not.toHaveBeenCalled();
});

it("sends nothing by itself when the question ends without a yes here", async () => {
  engine.groups = { g: asks(device("a")) };
  const first = make();
  const [message, voice] = [vi.fn(), vi.fn()];
  await first.before("g", "message", message);
  await first.before("g", "voice", voice, "a voice message");
  expect([first.holds(), first.names(), first.left()]).toEqual([true, ["a voice message"], []]);
  // A member has brought the group meanwhile.
  engine.groups.g = null;
  await first.look("g");
  expect(first.device()).toBeUndefined();
  expect(first.left()).toEqual(["a voice message"]);
  // Something new goes out alone.
  const next = vi.fn();
  await first.before("g", "message", next);
  expect(next).toHaveBeenCalledTimes(1);
  expect(voice).not.toHaveBeenCalled();
  await first.sendLeft();
  expect(voice).toHaveBeenCalledTimes(1);
  expect(message).not.toHaveBeenCalled();
  expect(first.left()).toEqual([]);
});

it("sends nothing after a no either, also when that ends the question", async () => {
  engine.groups = { g: asks(device("a")) };
  const first = make();
  const [message, sticker] = [vi.fn(), vi.fn()];
  await first.before("g", "message", message);
  await first.before("g", "sticker", sticker, "a sticker");
  api.answerGroupDevice.mockImplementationOnce(async () => {
    engine.groups.g = null;
  });
  await first.answer(false);
  expect(first.left()).toEqual(["a sticker"]);
  first.dropLeft();
  expect(first.left()).toEqual([]);
  expect(message).not.toHaveBeenCalled();
  expect(sticker).not.toHaveBeenCalled();
});

it("drops nothing when the chat looks again while a yes is on its way", async () => {
  engine.groups = { g: asks(device("a")) };
  const first = make();
  const message = vi.fn();
  await first.before("g", "message", message);
  api.answerGroupDevice.mockImplementationOnce(async () => {
    engine.groups = { g: null };
    // The engine tells of the change before the answer is back.
    await first.look("g");
  });
  await first.answer(true);
  expect(message).toHaveBeenCalledTimes(1);
  expect(first.tried()).toBe(false);
});

it("sends once what is done again by hand while the first one is left", async () => {
  engine.groups = { g: asks(device("a")) };
  const first = make();
  const [reaction, again, voice] = [vi.fn(), vi.fn(), vi.fn()];
  await first.before("g", "react", reaction, "the reaction 👍");
  await first.before("g", "voice", voice, "a voice message");
  engine.groups.g = null;
  await first.look("g");
  await first.before("g", "react", again, "the reaction 👍");
  expect(again).toHaveBeenCalledTimes(1);
  expect(first.left()).toEqual(["a voice message"]);
  await first.sendLeft();
  expect(reaction).not.toHaveBeenCalled();
  expect(again).toHaveBeenCalledTimes(1);
  expect(voice).toHaveBeenCalledTimes(1);
});

it("asks again before what is left goes out, and says what is lost", async () => {
  engine.groups = { g: asks(device("a")) };
  const lost = vi.fn();
  const first = createFirstWriting(openDevices, lost);
  const voice = vi.fn();
  await first.before("g", "voice", voice, "a voice message");
  engine.groups.g = null;
  await first.look("g");
  engine.groups.g = asks(device("b"));
  await first.sendLeft();
  expect(voice).not.toHaveBeenCalled();
  expect(first.device()?.id).toBe("b");
  expect(lost).not.toHaveBeenCalled();
  await first.look(null);
  expect(lost.mock.calls).toEqual([[["a voice message"]]]);
});

it("forgets what waits in another chat", async () => {
  engine.groups = { h: asks(device("a")) };
  const first = make();
  const other = vi.fn();
  await first.before("h", "message", other);
  await first.look("g");
  engine.groups.h = null;
  await first.look("h");
  expect(other).not.toHaveBeenCalled();
});

it("keeps the question when the answer couldn't be stored", async () => {
  engine.groups = { g: asks(device("a")) };
  const first = make();
  const act = vi.fn();
  await first.before("g", "message", act);
  api.answerGroupDevice.mockRejectedValueOnce("no space");
  await first.answer(true);
  expect(first.error()).toBe("no space");
  expect(first.device()?.id).toBe("a");
  await first.answer(true);
  expect(act).toHaveBeenCalledTimes(1);
});

it("asks when the group is opened if something isn't shown until the answer", async () => {
  engine.groups = { g: { ...asks(device("a")), changed: true, waits: true } };
  const first = make();
  await first.look("g");
  expect(first.device()?.id).toBe("a");
  expect(first.tried()).toBe(false);
  const act = vi.fn();
  await first.before("g", "message", act);
  expect(first.tried()).toBe(true);
  await first.answer(true);
  expect(act).toHaveBeenCalledTimes(1);
  expect(first.device()).toBeUndefined();
  // Answered once, and gone for good.
  await first.look("g");
  expect(first.device()).toBeUndefined();
});

it("asks nothing on opening once every device got a no", async () => {
  engine.groups = { g: { ...asks(device("a", { said_no: true })), waits: true } };
  const first = make();
  await first.look("g");
  expect(first.device()).toBeUndefined();
  expect(first.closed()).toBe(true);
});

it("asks for several groups before anything goes to one of them", async () => {
  engine.groups = { g: asks(device("a")), h: asks(device("b")) };
  const first = make();
  const act = vi.fn();
  const at = vi.fn();
  await first.beforeAll(["g", "h"], "forward", act, at);
  await first.answer(true);
  expect(first.device()?.id).toBe("b");
  expect(act).not.toHaveBeenCalled();
  await first.answer(true);
  expect(act).toHaveBeenCalledTimes(1);
  expect(at.mock.calls).toEqual([["g"], ["h"]]);
});
