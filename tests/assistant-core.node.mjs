/** Runs the actual TypeScript modules with mocked browser/provider boundaries.
 * No network, microphone, credentials, or model calls are used by these tests.
 * Run: node --test tests/assistant-core.node.mjs (after npm ci). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadSource(path, mocks = {}, extra = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: path,
    reportDiagnostics: true,
  });
  assert.equal(output.diagnostics?.filter((d) => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0);
  const module = { exports: {} };
  vm.runInNewContext(output.outputText, {
    exports: module.exports, module,
    require: (id) => {
      if (!(id in mocks)) throw new Error(`Unexpected dependency: ${id}`);
      return mocks[id];
    }, console, ...extra,
  }, { filename: path });
  return module.exports;
}

const activity = loadSource("../core/ai/activity.ts");
const base = () => ({
  voiceStatus: "idle", voiceError: null, voicePending: false,
  chatStreaming: false, chatError: null, chatPendingCount: 0, playback: "idle",
  sessions: {}, approvals: [], history: [], now: 100000,
});
const derive = (patch) => activity.deriveAssistantActivity({ ...base(), ...patch });
const session = (status = "running") => ({ taskId: "task-1", status, startedAt: 99000 });
const approval = (patch = {}) => ({ id: "approval-1", taskId: "task-1", expiresAt: 110000, ...patch });

for (const [name, patch, expected] of [
  ["idle baseline", {}, "idle"],
  ["voice off is not a system failure", { voiceStatus: "off" }, "idle"],
  ["unsupported voice preserves typed chat", { voiceStatus: "unavailable" }, "idle"],
  ["listening overrides old model error", { voiceStatus: "listening", chatError: "old error" }, "listening"],
  ["speech preparation is not reported as playback", { playback: "preparing" }, "processing"],
  ["actual speech lifecycle", { playback: "speaking" }, "speaking"],
  ["voice processing", { voiceStatus: "processing" }, "processing"],
  ["chat streaming overrides old error", { chatStreaming: true, voiceError: "old error" }, "processing"],
  ["task execution", { sessions: { "task-1": session() } }, "running"],
  ["queued is not running", { sessions: { "task-1": session("queued") } }, "processing"],
  ["planning", { sessions: { "task-1": session("planning") } }, "processing"],
  ["chat proposal needs review", { chatPendingCount: 1, chatStreaming: true }, "awaiting-approval"],
  ["voice confirmation needs review", { voicePending: true }, "awaiting-approval"],
  ["awaiting step remains visible", { sessions: { "task-1": session("awaiting-step-approval") } }, "awaiting-approval"],
  ["explicit current error", { chatError: "Provider unavailable" }, "error"],
  ["recent cancellation remains distinct", { history: [{ taskId: "a", status: "cancelled", endedAt: 99000 }] }, "cancelled"],
  ["recent failure", { history: [{ taskId: "a", status: "failed", endedAt: 99000 }] }, "error"],
  ["timeout is not success", { history: [{ taskId: "a", status: "timed-out", endedAt: 99000 }] }, "error"],
  ["old terminal event expires", { history: [{ taskId: "a", status: "failed", endedAt: 80000 }] }, "idle"],
  ["future history is ignored", { history: [{ taskId: "a", status: "failed", endedAt: 200000 }] }, "idle"],
  ["recorded completion does not invent ongoing work", { history: [{ taskId: "a", status: "completed", endedAt: 99000 }] }, "idle"],
  ["unknown status is not active", { sessions: { "task-1": session("invented") } }, "idle"],
]) {
  test(`activity: ${name}`, () => assert.equal(derive(patch).phase, expected));
}

test("approvals: expiry, orphan, terminal, and task binding checks", () => {
  const sessions = { "task-1": session("awaiting-plan-approval") };
  assert.equal(activity.isCurrentApproval(approval(), sessions, 100000), true);
  assert.equal(activity.isCurrentApproval(approval({ expiresAt: 100000 }), sessions, 100000), false);
  assert.equal(activity.isCurrentApproval(approval({ expiresAt: NaN }), sessions, 100000), false);
  assert.equal(activity.isCurrentApproval(approval(), sessions, NaN), false);
  assert.equal(activity.isCurrentApproval(approval(), {}, 100000), false);
  assert.equal(activity.isCurrentApproval(approval(), { "task-1": session("completed") }, 100000), false);
  assert.equal(activity.isCurrentApproval(approval(), { "task-1": { ...session(), taskId: "other" } }, 100000), false);
});

test("activity: counts are independent and input history is not reordered", () => {
  const history = Object.freeze([
    Object.freeze({ taskId: "a", status: "failed", endedAt: 98000 }),
    Object.freeze({ taskId: "b", status: "completed", endedAt: 99000 }),
  ]);
  assert.equal(derive({ history }).phase, "idle");
  const result = derive({
    voicePending: true, chatPendingCount: 2,
    sessions: { "task-1": session("awaiting-step-approval"), b: { ...session(), taskId: "b" } },
    approvals: [approval(), approval({ id: "expired", expiresAt: 90000 })],
  });
  assert.equal(result.reviewCount, 4);
  assert.equal(result.activeTasks, 2);
  assert.equal(history[0].taskId, "a");
});

const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function makeSpeech({ available = true, deferredPlay = false, failAudio = false } = {}) {
  const requests = [], utterances = [], elements = [], revoked = [], duck = [];
  const play = deferred();
  let cancelEnds = false;
  const provider = {
    available: () => available,
    speaking: false,
    speak: (text, opts) => { utterances.push({ text, opts }); },
    cancel: () => { if (cancelEnds) utterances.at(-1)?.opts.onend?.(); },
  };
  class AudioStub {
    constructor(url) {
      if (failAudio) throw new Error("Audio construction failed");
      this.url = url; this.currentTime = 0;
      this.onplaying = this.onended = this.onerror = null;
      elements.push(this);
    }
    play() {
      if (deferredPlay) return play.promise;
      this.onplaying?.();
      return Promise.resolve();
    }
    pause() { this.paused = true; }
  }
  const exports = loadSource("../core/voice/tts.ts", {
    "./providers": { createTTSProvider: () => provider },
    "@/core/audio/synth": { audio: { setDuck: (value) => duck.push(value) } },
    "@/stores/ai": { useAiStore: { getState: () => ({ config: null }) } },
  }, {
    window: {}, Audio: AudioStub, AbortController, Blob, Uint8Array, atob,
    URL: { createObjectURL: () => "blob:fixture", revokeObjectURL: (url) => revoked.push(url) },
    fetch: (url, options) => {
      const pending = deferred(); requests.push({ url, options, ...pending }); return pending.promise;
    },
  });
  return {
    tts: exports.tts, requests, utterances, elements, revoked, duck, play,
    cancelFiresEnd: () => { cancelEnds = true; },
    respond: (index, data = { audioBase64: "YQ==" }) => requests[index].resolve({ ok: true, json: async () => data }),
  };
}

test("speech: preparing, playing, ended, and subscription cleanup", async () => {
  const h = makeSpeech(); const states = []; let ended = 0;
  const unsubscribe = h.tts.subscribe(() => states.push(h.tts.getPlaybackState()));
  assert.equal(h.tts.getServerPlaybackState(), "idle");
  h.tts.speak("Hello", { onend: () => ended++ });
  assert.equal(h.tts.getPlaybackState(), "preparing");
  h.respond(0); await flush();
  assert.equal(h.tts.getPlaybackState(), "speaking");
  h.elements[0].onended();
  assert.equal(h.tts.getPlaybackState(), "idle");
  assert.equal(ended, 1); assert.equal(h.revoked.length, 1);
  assert.deepEqual(states, ["preparing", "speaking", "idle"]);
  unsubscribe(); h.tts.speak("Another"); h.tts.cancel();
  assert.equal(states.length, 3);
});

test("speech: cancel before fetch resolves does not restart output", async () => {
  const h = makeSpeech(); let ended = 0;
  h.tts.speak("Hello", { onend: () => ended++ }); h.tts.cancel(); h.respond(0); await flush();
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.equal(h.utterances.length, 0); assert.equal(h.elements.length, 0);
  assert.equal(ended, 1); assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: cancellation during JSON decode never triggers fallback", async () => {
  const h = makeSpeech(); const body = deferred();
  h.tts.speak("Old reply");
  h.requests[0].resolve({ ok: true, json: () => body.promise }); await flush();
  h.tts.cancel(); body.resolve({}); await flush();
  assert.equal(h.utterances.length, 0); assert.equal(h.elements.length, 0);
  assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: replacement ignores the superseded HTTP failure", async () => {
  const h = makeSpeech(); let firstEnded = 0;
  h.tts.speak("First", { onend: () => firstEnded++ }); h.tts.speak("Second");
  h.requests[0].resolve({ ok: false }); h.respond(1); await flush();
  assert.equal(h.utterances.length, 0); assert.equal(h.elements.length, 1);
  assert.equal(firstEnded, 1); assert.equal(h.tts.getPlaybackState(), "speaking");
});

test("speech: old audio events cannot end or replace newer speech", async () => {
  const h = makeSpeech(); h.tts.speak("First"); h.respond(0); await flush();
  const oldEnded = h.elements[0].onended, oldError = h.elements[0].onerror;
  h.tts.speak("Second"); h.respond(1); await flush();
  oldEnded(); oldError();
  assert.equal(h.utterances.length, 0); assert.equal(h.tts.getPlaybackState(), "speaking");
  assert.equal(h.elements[0].onended, null); assert.equal(h.elements[0].onerror, null);
});

test("speech: late play rejection after cancel never starts fallback", async () => {
  const h = makeSpeech({ deferredPlay: true });
  h.tts.speak("Hello"); h.respond(0); await flush();
  h.tts.cancel(); h.play.reject(new Error("Playback was interrupted")); await flush();
  assert.equal(h.utterances.length, 0); assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: synchronous provider cancel callback cannot advance the queue", async () => {
  const h = makeSpeech(); let ended = 0;
  h.tts.speak("A".repeat(150) + ". " + "B".repeat(150) + ".", { onend: () => ended++ });
  h.requests[0].resolve({ ok: false }); await flush();
  assert.equal(h.utterances.length, 1); h.cancelFiresEnd(); h.tts.cancel();
  assert.equal(h.utterances.length, 1); assert.equal(ended, 1);
  assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: exhausted fallback returns idle and invokes onend once", async () => {
  const h = makeSpeech({ available: false }); let ended = 0;
  h.tts.speak("Hello", { onend: () => ended++ }); h.requests[0].resolve({ ok: false }); await flush();
  assert.equal(ended, 1); assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: Audio construction failure revokes the blob before fallback", async () => {
  const h = makeSpeech({ failAudio: true }); h.tts.speak("Hello"); h.respond(0); await flush();
  assert.equal(h.revoked.length, 1); assert.equal(h.utterances.length, 1);
});

test("speech: error event and rejected play cannot start fallback twice", async () => {
  const h = makeSpeech({ deferredPlay: true }); h.tts.speak("Hello"); h.respond(0); await flush();
  h.elements[0].onerror(); h.play.reject(new Error("Decode failed")); await flush();
  assert.equal(h.utterances.length, 1);
});

test("speech: missing audio uses fallback and completes normally", async () => {
  const h = makeSpeech(); let ended = 0;
  h.tts.speak("Hello", { onend: () => ended++ }); h.respond(0, {}); await flush();
  assert.equal(h.utterances.length, 1); h.utterances[0].opts.onend();
  assert.equal(ended, 1); assert.equal(h.tts.getPlaybackState(), "idle");
});

test("speech: empty input does not send a request", () => {
  const h = makeSpeech(); let ended = 0; h.tts.speak("  ", { onend: () => ended++ });
  assert.equal(h.requests.length, 0); assert.equal(ended, 1);
});

/** Component contract checks with mocked hooks. These are not browser/React
 * reconciliation tests; they exercise rendering gates and event delegation. */
function makeDock({ locked = false, stage = "ready", streaming = false, playback = "idle" } = {}) {
  const calls = [], notices = [];
  let stateIndex = 0;
  const now = Date.now();
  const data = {
    voice: { status: "idle", error: null, micMuted: false, wakeEnabled: false,
      providerId: "relay", availability: { stt: true }, interimTranscript: "",
      transcript: "", pendingConfirmation: null },
    ai: { streaming, lastError: null, pendingActions: [], config: null,
      stopStreaming: () => calls.push("chat-cancel") },
    agents: { sessions: { a: { taskId: "a", agentName: "Test agent", goal: "Review notes",
      status: "awaiting-step-approval", startedAt: now } },
      approvals: [{ id: "approval-a", taskId: "a", agentName: "Test agent", label: "Read notes",
        reason: "Manual policy", toolId: "file.read", expiresAt: now + 60000 }], history: [] },
    session: { stage, privacyLocked: locked, motionEnabled: true },
    settings: { motionEnabled: true },
    shell: { openPanel: (name) => calls.push(`open:${name}`) },
  };
  const store = (value) => Object.assign((select) => select(value), { getState: () => value });
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const exports = loadSource("../components/ai/assistant-control-dock.tsx", {
    react: {
      useState: (initial) => [stateIndex++ === 0 ? true : typeof initial === "function" ? initial() : initial,
        (value) => { if (typeof value === "string") notices.push(value); }],
      useEffect: () => {}, useRef: () => ({ current: null }), useSyncExternalStore: (_, get) => get(),
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/core/voice/store": { useVoiceStore: store(data.voice) },
    "@/core/voice/manager": { voiceManager: { toggleMic: async () => calls.push("mic"), cancel: () => calls.push("voice-cancel") } },
    "@/core/voice/tts": { tts: { subscribe: () => () => {}, getPlaybackState: () => playback,
      getServerPlaybackState: () => "idle", cancel: () => calls.push("speech-stop") } },
    "@/core/agents": { agentOS: { cancelTask: (id) => calls.push(`cancel:${id}`),
      cancelAllTasks: () => calls.push("tasks-stop"), resolveApproval: (task, id, granted) => {
        calls.push(`approval:${task}:${id}:${granted}`); return true;
      } } },
    "@/core/agents/store": { useAgentOSStore: store(data.agents) },
    "@/stores/ai": { useAiStore: store(data.ai) },
    "@/stores/session": { useSessionStore: store(data.session) },
    "@/stores/settings": { useSettingsStore: store(data.settings) },
    "@/stores/shell": { useShellStore: store(data.shell) },
    "@/core/ai/activity": activity,
    "./assistant-control-dock.module.css": { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) },
  });
  function expand(node) {
    if (node == null || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function") return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props.children) } };
  }
  const tree = expand(exports.AssistantControlDock());
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    nodes.push(node); visit(node.props.children);
  }
  visit(tree);
  const button = (label) => {
    const result = nodes.find((node) => node.type === "button" && node.props.children === label);
    assert.ok(result, `Missing button: ${label}`); return result.props;
  };
  return { tree, nodes, calls, notices, data, button };
}

test("dock: privacy lock unmounts sensitive content", () => {
  const h = makeDock({ locked: true }); assert.equal(h.tree, null); assert.equal(h.calls.length, 0);
});

test("dock: not rendered during vault boot", () => {
  const h = makeDock({ stage: "vault" }); assert.equal(h.tree, null); assert.equal(h.calls.length, 0);
});

test("dock: mounting never starts microphone, model, or tools", () => {
  const h = makeDock(); assert.ok(h.tree); assert.equal(h.calls.length, 0);
});

test("dock: Stop speech does not cancel chat, voice input, or tasks", () => {
  const h = makeDock({ playback: "speaking", streaming: true }); h.button("Stop speech").onClick();
  assert.deepEqual(h.calls, ["speech-stop"]);
});

test("dock: chat cancellation goes only to its existing owner", () => {
  const h = makeDock({ streaming: true }); h.button("Cancel reply").onClick();
  assert.deepEqual(h.calls, ["chat-cancel"]);
});

test("dock: approvals route to review; no new grant action exists", () => {
  const h = makeDock(); h.button("Review in AgentOS").onClick();
  assert.deepEqual(h.calls, ["open:agents"]);
  assert.equal(h.nodes.some((node) => node.type === "button" && /^(approve|grant)$/i.test(String(node.props.children))), false);
});

test("dock: stale denial re-reads expiry at click time", () => {
  const h = makeDock(); const deny = h.button("Deny"); assert.equal(deny.disabled, false);
  h.data.agents.approvals[0].expiresAt = Date.now() - 1; deny.onClick();
  assert.equal(h.calls.length, 0); assert.match(h.notices.at(-1), /expired/);
});

test("dock: denial binds the current task and approval IDs", () => {
  const h = makeDock(); h.button("Deny").onClick();
  assert.deepEqual(h.calls, ["approval:a:approval-a:false"]);
});

test("dock: removed approvals cannot be resolved by stale buttons", () => {
  const h = makeDock(); const deny = h.button("Deny"); h.data.agents.approvals = []; deny.onClick();
  assert.equal(h.calls.length, 0);
});
