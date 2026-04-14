import { useState, useEffect, useCallback } from "react";

/* ─── Design tokens ──────────────────────────────────────── */
const T = {
  bg:        "#06080f",
  surface:   "#0a0f1e",
  hi:        "#0f1628",
  border:    "#0f2040",
  borderHi:  "#1a3a70",
  accent:    "#d4a017",
  accentDim: "#d4a01718",
  text:      "#b8cce0",
  textHi:    "#ddeeff",
  muted:     "#3a5878",
  green:     "#22c55e",
  red:       "#ef4444",
  amber:     "#f59e0b",
};

const S = {
  btn: (v = "primary", sm) => ({
    display: "inline-flex", alignItems: "center", gap: 6,
    padding: sm ? "5px 10px" : "8px 16px",
    borderRadius: 6, border: "none", cursor: "pointer",
    fontSize: sm ? 11 : 13, fontWeight: 600,
    fontFamily: "'Syne', system-ui, sans-serif",
    transition: "all 0.15s",
    ...(v === "primary" ? { background: T.accent, color: "#060a12" } :
        v === "ghost"   ? { background: "transparent", color: T.muted, border: `1px solid ${T.border}` } :
        v === "danger"  ? { background: "#1a0808", color: T.red, border: `1px solid #3d1010` } :
        v === "success" ? { background: "#0a2a1a", color: T.green, border: `1px solid #16a34a40` } :
        v === "copy"    ? { background: "#0d1f3a", color: T.accent, border: `1px solid ${T.borderHi}` } :
                          { background: T.hi, color: T.text, border: `1px solid ${T.border}` }),
  }),
  inp: (multi) => ({
    width: "100%", background: T.surface, border: `1px solid ${T.border}`,
    borderRadius: 6, color: T.text, padding: "8px 12px",
    fontSize: 12, fontFamily: "'IBM Plex Mono', monospace",
    outline: "none", resize: multi ? "vertical" : "none",
    boxSizing: "border-box", lineHeight: 1.6,
  }),
  mono: { fontFamily: "'IBM Plex Mono', monospace" },
};

/* ─── Storage helpers ────────────────────────────────────── */
async function sget(k, d) {
  try { const r = await window.storage.get(k); return r ? JSON.parse(r.value) : d; }
  catch { return d; }
}
async function sset(k, v) {
  try { await window.storage.set(k, JSON.stringify(v)); } catch {}
}

function uid() { return Math.random().toString(36).slice(2, 9); }
function normalize(v, max = 5) { return Math.round((v / max) * 100); }

/* ─── Quality score labels ───────────────────────────────── */
const QUALITY_LABELS = {
  1: { label: "Poor", desc: "Completely wrong, irrelevant, or unusable", color: T.red },
  2: { label: "Below Average", desc: "Some relevant content but largely misses the task", color: "#f97316" },
  3: { label: "Adequate", desc: "Partially accomplishes the task with clear gaps", color: T.amber },
  4: { label: "Good", desc: "Mostly correct with minor issues or gaps", color: "#84cc16" },
  5: { label: "Excellent", desc: "Fully accomplishes the task as intended", color: T.green },
};

/* ─── Shared components ──────────────────────────────────── */
function Label({ children, hint }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", ...S.mono }}>{children}</div>
      {hint && <div style={{ fontSize: 11, color: "#2a4a6a", marginTop: 2, lineHeight: 1.4 }}>{hint}</div>}
    </div>
  );
}

function Hint({ children }) {
  return (
    <div style={{ background: "#0a1628", border: `1px solid #0f2040`, borderLeft: `3px solid ${T.accent}40`, borderRadius: 6, padding: "8px 12px", fontSize: 11, color: "#4a7090", lineHeight: 1.6, marginBottom: 10 }}>
      💡 {children}
    </div>
  );
}

function ScorePill({ score, large }) {
  if (score == null) return <span style={{ fontSize: large ? 13 : 11, color: T.muted, ...S.mono }}>—</span>;
  const c = score >= 70 ? T.green : score >= 40 ? T.amber : T.red;
  return (
    <span style={{ fontSize: large ? 15 : 11, fontWeight: 700, color: c, background: c + "18", padding: large ? "4px 10px" : "2px 8px", borderRadius: 20, ...S.mono }}>
      {score}
    </span>
  );
}

function StageBadge({ n, status }) {
  const c = status === "done" ? T.green : status === "active" ? T.accent : T.muted;
  return (
    <div style={{ width: 28, height: 28, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, flexShrink: 0, background: c + "18", border: `1.5px solid ${c}`, color: c, transition: "all 0.2s" }}>
      {status === "done" ? "✓" : n}
    </div>
  );
}

/* ─── CopilotBox: copy prompt + paste response ───────────── */
function CopilotBox({ prompt, onResponse, label = "Paste Copilot's Response", placeholder, disabled }) {
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState("");

  const copy = async () => {
    try { await navigator.clipboard.writeText(prompt); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { /* fallback */ }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* Prompt block */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <Label>Prompt to Copy into Copilot</Label>
          <button style={S.btn("copy", true)} onClick={copy}>
            {copied ? "✓ Copied!" : "📋 Copy Prompt"}
          </button>
        </div>
        <div style={{ background: T.bg, border: `1px solid ${T.borderHi}`, borderRadius: 8, padding: "12px 14px", fontSize: 11, color: T.text, lineHeight: 1.7, ...S.mono, whiteSpace: "pre-wrap", maxHeight: 220, overflowY: "auto" }}>
          {prompt}
        </div>
      </div>

      {/* Paste area */}
      <div>
        <Label>{label}</Label>
        <textarea
          style={{ ...S.inp(true), minHeight: 120, opacity: disabled ? 0.5 : 1 }}
          value={pasted}
          onChange={e => { setPasted(e.target.value); onResponse(e.target.value); }}
          placeholder={placeholder || "Paste the full response from Copilot here…"}
          disabled={disabled}
        />
      </div>
    </div>
  );
}

/* ─── Quality Rating ─────────────────────────────────────── */
function QualityRating({ value, onChange }) {
  return (
    <div>
      <Label hint="Rate the output on a single 1–5 scale. All other quality dimensions (accuracy, relevance, format) follow from this.">
        Output Quality Rating
      </Label>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        {[1, 2, 3, 4, 5].map(n => {
          const q = QUALITY_LABELS[n];
          const sel = value === n;
          return (
            <button key={n} onClick={() => onChange(n)} style={{
              flex: 1, padding: "10px 4px", borderRadius: 8, border: `2px solid ${sel ? q.color : T.border}`,
              background: sel ? q.color + "20" : T.surface, cursor: "pointer",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 3, transition: "all 0.15s",
            }}>
              <span style={{ fontSize: 18, fontWeight: 800, color: sel ? q.color : T.muted, ...S.mono }}>{n}</span>
              <span style={{ fontSize: 9, fontWeight: 700, color: sel ? q.color : T.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{q.label}</span>
            </button>
          );
        })}
      </div>
      {value && (
        <div style={{ fontSize: 11, color: QUALITY_LABELS[value].color, background: QUALITY_LABELS[value].color + "12", padding: "6px 10px", borderRadius: 6, ...S.mono }}>
          {QUALITY_LABELS[value].desc}
        </div>
      )}
    </div>
  );
}

/* ─── App root ───────────────────────────────────────────── */
export default function App() {
  const [tasks,      setTasks]      = useState([]);
  const [iters,      setIters]      = useState([]);
  const [devsets,    setDevsets]    = useState({});
  const [view,       setView]       = useState("dashboard"); // dashboard | task:{id} | stats
  const [showAdd,    setShowAdd]    = useState(false);
  const [loaded,     setLoaded]     = useState(false);

  // Load
  useEffect(() => {
    (async () => {
      setTasks(await sget("spop_tasks", []));
      setIters(await sget("spop_iters", []));
      setDevsets(await sget("spop_devsets", {}));
      setLoaded(true);
    })();
  }, []);

  // Persist
  useEffect(() => { if (loaded) sset("spop_tasks", tasks); }, [tasks, loaded]);
  useEffect(() => { if (loaded) sset("spop_iters", iters); }, [iters, loaded]);
  useEffect(() => { if (loaded) sset("spop_devsets", devsets); }, [devsets, loaded]);

  const addTask = useCallback(t => {
    setTasks(p => [...p, t]);
    setView(`task:${t.id}`);
  }, []);

  const updateTask = useCallback(t => setTasks(p => p.map(x => x.id === t.id ? t : x)), []);
  const addIter = useCallback(it => setIters(p => [...p, it]), []);
  const updateDevset = useCallback((tid, ds) => setDevsets(p => ({ ...p, [tid]: ds })), []);

  const activeTask = view.startsWith("task:") ? tasks.find(t => t.id === view.slice(5)) : null;

  return (
    <div style={{ minHeight: "100vh", background: T.bg, color: T.text, fontFamily: "'Syne', system-ui, sans-serif" }}>
      {/* Google Fonts */}
      <style>{`@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;700&family=Syne:wght@400;600;700;800&display=swap');`}</style>

      {/* Nav */}
      <div style={{ borderBottom: `1px solid ${T.border}`, background: T.surface, padding: "0 24px", display: "flex", alignItems: "center", gap: 0, position: "sticky", top: 0, zIndex: 10 }}>
        <button onClick={() => setView("dashboard")} style={{ background: "none", border: "none", cursor: "pointer", padding: "14px 0", marginRight: 24 }}>
          <span style={{ fontSize: 15, fontWeight: 800, color: T.accent, letterSpacing: "-0.02em" }}>SPOP</span>
          <span style={{ fontSize: 10, color: T.muted, marginLeft: 6, ...S.mono }}>toolkit v4</span>
        </button>
        {["dashboard", "stats"].map(v => (
          <button key={v} onClick={() => setView(v)} style={{ background: "none", border: "none", borderBottom: `2px solid ${view === v ? T.accent : "transparent"}`, cursor: "pointer", padding: "14px 14px", fontSize: 12, fontWeight: 600, color: view === v ? T.accent : T.muted, textTransform: "capitalize", transition: "all 0.1s" }}>{v}</button>
        ))}
        {activeTask && (
          <>
            <span style={{ color: T.border, padding: "0 6px" }}>›</span>
            <span style={{ padding: "14px 10px", fontSize: 12, color: T.text, maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{activeTask.description.slice(0, 50)}{activeTask.description.length > 50 ? "…" : ""}</span>
          </>
        )}
        <div style={{ flex: 1 }} />
        <button style={S.btn()} onClick={() => setShowAdd(true)}>+ New Task</button>
      </div>

      {/* Content */}
      <div style={{ maxWidth: 860, margin: "0 auto", padding: "28px 20px" }}>
        {view === "dashboard" && (
          <Dashboard tasks={tasks} iterations={iters} onOpen={id => setView(`task:${id}`)} onNew={() => setShowAdd(true)} />
        )}
        {view === "stats" && (
          <Stats tasks={tasks} iterations={iters} />
        )}
        {activeTask && (
          <TaskView
            task={activeTask}
            iterations={iters.filter(i => i.taskId === activeTask.id)}
            devset={devsets[activeTask.id] || []}
            onUpdateTask={updateTask}
            onAddIteration={addIter}
            onUpdateDevset={ds => updateDevset(activeTask.id, ds)}
          />
        )}
      </div>

      {showAdd && <AddTaskModal onAdd={addTask} onClose={() => setShowAdd(false)} />}
    </div>
  );
}

/* ─── Dashboard ──────────────────────────────────────────── */
function Dashboard({ tasks, iterations, onOpen, onNew }) {
  if (!tasks.length) return (
    <div style={{ textAlign: "center", padding: "80px 20px" }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>◈</div>
      <h2 style={{ fontSize: 22, fontWeight: 700, color: T.textHi, marginBottom: 8 }}>No tasks yet</h2>
      <p style={{ color: T.muted, fontSize: 14, marginBottom: 24 }}>Create a task to start optimizing your prompts with Copilot</p>
      <button style={S.btn()} onClick={onNew}>+ Create First Task</button>
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: T.textHi }}>Tasks ({tasks.length})</h2>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
        {tasks.map(t => {
          const done = t.currentStage > 6;
          const stage = Math.min(t.currentStage || 1, 6);
          return (
            <div key={t.id} onClick={() => onOpen(t.id)} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, padding: 18, cursor: "pointer", transition: "border-color 0.15s", position: "relative" }}
              onMouseEnter={e => e.currentTarget.style.borderColor = T.borderHi}
              onMouseLeave={e => e.currentTarget.style.borderColor = T.border}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
                <div style={{ fontSize: 9, color: T.muted, ...S.mono, textTransform: "uppercase" }}>{t.taskType || "task"}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {done && <span style={{ fontSize: 10, color: T.green }}>★</span>}
                  <ScorePill score={t.latestScore} />
                </div>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: T.textHi, lineHeight: 1.4, marginBottom: 12 }}>{t.description}</div>
              <div style={{ display: "flex", gap: 2, marginBottom: 8 }}>
                {[1,2,3,4,5,6].map(n => (
                  <div key={n} style={{ flex: 1, height: 3, borderRadius: 2, background: done ? T.green : n < stage ? T.green : n === stage ? T.accent : T.border }} />
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: T.muted, ...S.mono }}>
                <span>Stage {stage}/6</span>
                <span>Iter {t.currentIteration || 0}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Add Task Modal ─────────────────────────────────────── */
function AddTaskModal({ onAdd, onClose }) {
  const [form, setForm] = useState({
    taskType: "summarization",
    description: "",
    promptA: "",
    promptB: "",
  });

  const valid = form.description.trim() && form.promptA.trim() && form.promptB.trim();

  const submit = () => {
    const id = uid();
    onAdd({
      id,
      createdAt: new Date().toISOString(),
      taskType: form.taskType,
      description: form.description.trim(),
      prompts: { A: form.promptA.trim(), B: form.promptB.trim(), C: form.promptA.trim() },
      currentInstructions: form.promptA.trim(),
      subModules: [],
      baselineScore: null,
      latestScore: null,
      currentStage: 1,
      currentIteration: 0,
    });
    onClose();
  };

  const ov = { position: "fixed", inset: 0, background: "#06080fcc", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" };
  const box = { background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 14, padding: 28, width: "100%", maxWidth: 560, maxHeight: "90vh", overflowY: "auto" };

  return (
    <div style={ov} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={box}>
        <h3 style={{ fontSize: 18, fontWeight: 700, color: T.textHi, marginBottom: 4 }}>New Optimization Task</h3>
        <p style={{ fontSize: 12, color: T.muted, marginBottom: 22 }}>
          Define the task you want to optimize a prompt for. You'll run it through Copilot at each stage.
        </p>

        <div style={{ marginBottom: 16 }}>
          <Label hint="The general category of this task. Examples: summarization, classification, Q&A, email drafting, code review, data extraction">
            Task Type
          </Label>
          <Hint>e.g. "summarization" if you want the model to condense documents, "classification" if you're sorting items into categories</Hint>
          <select value={form.taskType} onChange={e => setForm(p => ({ ...p, taskType: e.target.value }))} style={{ ...S.inp(), fontSize: 12 }}>
            {["summarization","classification","Q&A","email drafting","code generation","code review","data extraction","translation","other"].map(o => <option key={o}>{o}</option>)}
          </select>
        </div>

        <div style={{ marginBottom: 16 }}>
          <Label hint="A one-sentence description of what you want the model to do. Be specific about the output you expect.">
            Task Description
          </Label>
          <Hint>e.g. "Summarize internal HR policy documents into 3 clear bullet points for a non-technical employee audience" — not just "summarize documents"</Hint>
          <textarea style={{ ...S.inp(true), minHeight: 70 }} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Summarize internal HR policy documents into 3 bullet points for non-technical employees" />
        </div>

        <div style={{ marginBottom: 16 }}>
          <Label hint="Your first prompt attempt (Condition A). This is your starting point — it doesn't need to be perfect.">
            Initial Prompt (Condition A)
          </Label>
          <Hint>e.g. "You are a helpful assistant. Summarize the following document into 3 bullet points." — This is what you'd write on a first try.</Hint>
          <textarea style={{ ...S.inp(true), minHeight: 90 }} value={form.promptA} onChange={e => setForm(p => ({ ...p, promptA: e.target.value }))} placeholder="You are a helpful assistant. Summarize the following document into 3 bullet points." />
        </div>

        <div style={{ marginBottom: 24 }}>
          <Label hint="A second prompt variation (Condition B). Try a different angle, role, or framing from Condition A.">
            Alternative Prompt (Condition B)
          </Label>
          <Hint>e.g. "You are an expert at simplifying complex documents. Your job is to distill the key points of the text below into exactly 3 bullet points in plain English." — Same task, different framing.</Hint>
          <textarea style={{ ...S.inp(true), minHeight: 90 }} value={form.promptB} onChange={e => setForm(p => ({ ...p, promptB: e.target.value }))} placeholder="You are an expert at simplifying complex documents. Distill the key points below into exactly 3 bullet points in plain English." />
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button style={S.btn("ghost")} onClick={onClose}>Cancel</button>
          <button style={S.btn()} onClick={submit} disabled={!valid}>Create Task →</button>
        </div>
      </div>
    </div>
  );
}

/* ─── Task View ──────────────────────────────────────────── */
const STAGE_NAMES = ["", "Decompose", "Prototype", "Diagnose", "Refine", "Stress-Test", "Converge"];

function TaskView({ task, iterations, devset, onUpdateTask, onAddIteration, onUpdateDevset }) {
  const [tab, setTab] = useState("pipeline");
  const stage = task.currentStage || 1;
  const done = stage > 6;

  const STAGES = [
    { n: 1, name: "Decompose",   Component: Stage1 },
    { n: 2, name: "Prototype",   Component: Stage2 },
    { n: 3, name: "Diagnose",    Component: Stage3 },
    { n: 4, name: "Refine",      Component: Stage4 },
    { n: 5, name: "Stress-Test", Component: Stage5 },
    { n: 6, name: "Converge",    Component: Stage6 },
  ];

  return (
    <div>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 9, color: T.muted, ...S.mono, marginBottom: 4, textTransform: "uppercase", letterSpacing: "0.1em" }}>{task.taskType} · {task.id}</div>
          <h1 style={{ fontSize: 18, fontWeight: 700, color: T.textHi, lineHeight: 1.4, maxWidth: 560 }}>{task.description}</h1>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0, marginLeft: 16 }}>
          <ScorePill score={task.latestScore} large />
          <div style={{ fontSize: 10, color: T.muted, marginTop: 4, ...S.mono }}>Stage {Math.min(stage, 6)}/6 · Iter {task.currentIteration || 0}</div>
          {done && <div style={{ fontSize: 10, color: T.green, marginTop: 2 }}>★ Converged</div>}
        </div>
      </div>

      {/* Progress bar */}
      <div style={{ display: "flex", gap: 3, marginBottom: 22 }}>
        {[1,2,3,4,5,6].map(n => (
          <div key={n} style={{ flex: 1, height: 4, borderRadius: 2, background: done ? T.green : n < stage ? T.green : n === stage ? T.accent : T.border, transition: "background 0.3s" }} />
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", borderBottom: `1px solid ${T.border}`, marginBottom: 22 }}>
        {["pipeline", "devset", "instructions"].map(t2 => (
          <button key={t2} onClick={() => setTab(t2)} style={{ padding: "9px 16px", background: "none", border: "none", borderBottom: `2px solid ${tab === t2 ? T.accent : "transparent"}`, cursor: "pointer", fontSize: 12, fontWeight: 600, color: tab === t2 ? T.accent : T.muted, transition: "all 0.1s", textTransform: "capitalize" }}>{t2}</button>
        ))}
      </div>

      {tab === "pipeline" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {done && (
            <div style={{ background: "#0a2a1a", border: `1px solid ${T.green}44`, borderRadius: 10, padding: 20, textAlign: "center", marginBottom: 4 }}>
              <div style={{ fontSize: 24, marginBottom: 6 }}>★</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: T.green }}>Optimization Complete</div>
              <div style={{ fontSize: 12, color: T.muted, marginTop: 4 }}>Check the Instructions tab for your final optimized prompt</div>
              <button style={{ ...S.btn("ghost"), marginTop: 14 }} onClick={() => onUpdateTask({ ...task, currentStage: 3 })}>⟳ Continue Iterating</button>
            </div>
          )}
          {STAGES.map(({ n, name, Component }) => {
            const status = done ? "done" : n < stage ? "done" : n === stage ? "active" : "pending";
            const stageIters = iterations.filter(i => i.stage === n);
            return (
              <div key={n} style={{ background: status === "active" ? T.hi : T.surface, border: `1px solid ${status === "active" ? T.borderHi : T.border}`, borderRadius: 10, overflow: "hidden", boxShadow: status === "active" ? `0 0 24px ${T.accent}12` : "none", transition: "all 0.2s" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" }}>
                  <StageBadge n={n} status={status} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: status === "pending" ? T.muted : T.textHi }}>{name}</div>
                    {stageIters.length > 0 && <div style={{ fontSize: 10, color: T.muted, ...S.mono, marginTop: 1 }}>{stageIters.length} run(s)</div>}
                  </div>
                  {status === "done" && <span style={{ fontSize: 10, color: T.green, ...S.mono }}>complete</span>}
                </div>
                {status === "active" && (
                  <div style={{ borderTop: `1px solid ${T.border}`, padding: 18 }}>
                    <Component
                      task={task}
                      devset={devset}
                      iterations={stageIters}
                      allIterations={iterations}
                      onUpdateTask={onUpdateTask}
                      onAddIteration={onAddIteration}
                      onAdvance={() => onUpdateTask({ ...task, currentStage: n + 1 })}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === "devset" && (
        <DevsetPanel devset={devset} task={task} onUpdate={onUpdateDevset} />
      )}

      {tab === "instructions" && (
        <InstructionsPanel task={task} iterations={iterations} onUpdateTask={onUpdateTask} />
      )}
    </div>
  );
}

/* ─── Stage 1: Decompose ─────────────────────────────────── */
function Stage1({ task, onUpdateTask, onAddIteration, onAdvance }) {
  const [response, setResponse] = useState("");
  const [modules,  setModules]  = useState(task.subModules || []);
  const [newMod,   setNewMod]   = useState({ name: "", objective: "", signature: "" });

  const prompt = `You are a DSPy prompt engineering expert.

Break this task into 2–5 atomic sub-modules. Each sub-module should represent a single, distinct step in the pipeline.

Task: ${task.description}

For each sub-module, output exactly:
Name: <short snake_case name, e.g. extract_key_points>
Signature: <inputs> -> <outputs, e.g. document -> bullet_points>
Objective: <one sentence describing what this step does>

Number each module.`;

const cleanLine = (line) => line
  .replace(/\*\*/g, "").replace(/\*/g, "").replace(/`/g, "")
  .replace(/^#+\s*/, "").replace(/^-+\s*/, "").replace(/^>\s*/, "")
  .replace(/__/g, "").trim();

  const parseResponse = (text) => {
    const parsed = [];
    let cur = null;
    for (const raw of text.split("\n")) {
      const line = cleanLine(raw);
      const nm  = line.match(/^(?:\d+[\.\)]\s*)?Name[:：]\s*(.+)/i);
      const sig = line.match(/^Signature[:：]\s*(.+)/i);
      const obj = line.match(/^Objective[:：]\s*(.+)/i);
      if (nm) { if (cur?.name) parsed.push(cur); cur = { name: cleanLine(nm[1]), signature: "", objective: "" }; }
      if (sig && cur) cur.signature = cleanLine(sig[1]);
      if (obj && cur) cur.objective = cleanLine(obj[1]);
    }
    if (cur?.name) parsed.push(cur);
    if (parsed.length > 0) setModules(parsed);
  };

  const confirm = () => {
    const updated = { ...task, subModules: modules };
    onUpdateTask(updated);
    onAddIteration({ taskId: task.id, stage: 1, stageName: "Decompose", iteration: 0, timestamp: new Date().toISOString(), subModules: modules });
    onAdvance();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Copilot will break your task into smaller sub-modules (like functions in a pipeline). This gives structure to what you're optimizing. For a summarization task, sub-modules might be: <em>extract_key_facts → generate_bullets → format_output</em>.
        </p>
      </div>

      <CopilotBox
        prompt={prompt}
        onResponse={text => { setResponse(text); parseResponse(text); }}
        label="Paste Copilot's Decomposition Response"
        placeholder="Paste Copilot's response here. It should list Name, Signature, and Objective for 2–5 sub-modules."
      />

      {modules.length > 0 && (
        <div>
          <Label hint="These are the sub-modules extracted from Copilot's response. Edit or add your own.">
            Extracted Sub-Modules ({modules.length})
          </Label>
          {modules.map((m, i) => (
            <div key={i} style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6, padding: "10px 12px", marginBottom: 6, display: "flex", gap: 10, alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: T.textHi }}>{m.name}</div>
                {m.signature && <div style={{ fontSize: 10, color: T.muted, ...S.mono, marginTop: 2 }}>{m.signature}</div>}
                {m.objective && <div style={{ fontSize: 11, color: "#5a7296", marginTop: 3, lineHeight: 1.4 }}>{m.objective}</div>}
              </div>
              <button onClick={() => setModules(p => p.filter((_, j) => j !== i))} style={{ background: "none", border: "none", cursor: "pointer", color: T.muted, fontSize: 16, padding: "0 2px" }}>×</button>
            </div>
          ))}

          {/* Add manually */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr auto", gap: 8, marginTop: 8 }}>
            <input style={S.inp()} value={newMod.name} onChange={e => setNewMod(p => ({ ...p, name: e.target.value }))} placeholder="Module name" />
            <input style={S.inp()} value={newMod.objective} onChange={e => setNewMod(p => ({ ...p, objective: e.target.value }))} placeholder="Objective" />
            <button style={S.btn("secondary")} onClick={() => { if (newMod.name) { setModules(p => [...p, { ...newMod }]); setNewMod({ name: "", objective: "", signature: "" }); } }}>Add</button>
          </div>
        </div>
      )}

      {modules.length === 0 && !response && (
        <Hint>Copy the prompt above into Copilot, then paste the full response back here. The sub-modules will be extracted automatically.</Hint>
      )}

      {modules.length > 0 && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button style={S.btn()} onClick={confirm}>Confirm Sub-Modules & Continue →</button>
        </div>
      )}
    </div>
  );
}

/* ─── Stage 2: Prototype ─────────────────────────────────── */
function Stage2({ task, devset, onUpdateTask, onAddIteration, onAdvance }) {
  const [testInput, setTestInput] = useState(devset[0]?.input || "");
  const [pasted,    setPasted]    = useState("");
  const [quality,   setQuality]   = useState(null);

  const prompt = `${task.currentInstructions || task.description}

---

${testInput || "[paste your test input here before copying]"}`;

  const save = () => {
    const norm = normalize(quality);
    onUpdateTask({ ...task, baselineScore: norm, latestScore: norm });
    onAddIteration({ taskId: task.id, stage: 2, stageName: "Prototype", iteration: 0, timestamp: new Date().toISOString(), testInput, output: pasted, qualityRating: quality, baselineScore: norm });
    onAdvance();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Run your current prompt against a real test input to establish a baseline. This tells us where to start. The quality score you give here becomes the baseline all future iterations are measured against.
        </p>
      </div>

      <div>
        <Label hint="A realistic example of what a real user would send to this prompt. Pull from real data if possible.">
          Test Input
        </Label>
        <Hint>
          For a summarization task: paste a real document or paragraph you'd want summarized.
          For a classification task: paste a real item you'd want classified.
          For email drafting: describe the situation (e.g. "Follow-up to client after missed deadline, professional tone").
        </Hint>
        <textarea
          style={{ ...S.inp(true), minHeight: 100 }}
          value={testInput}
          onChange={e => setTestInput(e.target.value)}
          placeholder="Paste a real test input here. This will be appended to your prompt when you copy it to Copilot."
        />
      </div>

      {testInput.trim() && (
        <CopilotBox
          prompt={prompt}
          onResponse={setPasted}
          label="Paste Copilot's Output"
          placeholder="Paste exactly what Copilot returned for this input. Don't edit it — rate it as-is."
        />
      )}

      {pasted.trim() && (
        <QualityRating value={quality} onChange={setQuality} />
      )}

      {quality && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button style={S.btn()} onClick={save}>
            Save Baseline (Quality {quality}/5 = {normalize(quality)}%) & Diagnose →
          </button>
        </div>
      )}
    </div>
  );
}

/* ─── Stage 3: Diagnose ──────────────────────────────────── */
const FAIL_CATS = ["missing_context","ambiguity","format_drift","hallucination","incomplete_output","wrong_granularity","tone_mismatch","instruction_ignored","edge_case_failure","other"];

function Stage3({ task, allIterations, onUpdateTask, onAddIteration, onAdvance }) {
  const [response,  setResponse]  = useState("");
  const [failures,  setFailures]  = useState([]);
  const [newF,      setNewF]      = useState({ category: "missing_context", severity: "medium", description: "" });

  const lastProto = [...allIterations].reverse().find(i => i.stage === 2);
  const output = lastProto?.output || "(no output recorded)";
  const testInput = lastProto?.testInput || "(no input recorded)";

  const prompt = `You are a prompt failure analyst.

Your job is to identify why a language model output failed to meet expectations.

Task: ${task.description}

Current Prompt/Instructions:
${task.currentInstructions || task.description}

Test Input:
${testInput}

Model Output (from previous run):
${output}

Identify 2–4 specific failure modes. For each, provide:
Category: <one of: missing_context, ambiguity, format_drift, hallucination, incomplete_output, wrong_granularity, tone_mismatch, instruction_ignored, edge_case_failure, other>
Severity: <high / medium / low>
Description: <one sentence explaining what went wrong and why>

Number each failure mode.`;

  const parseAndSet = (text) => {
    setResponse(text);
    const parsed = [];
    let cur = null;
    for (const line of text.split("\n")) {
      const cat = line.match(/^(?:\d+[\.\)]\s*)?Category[:：]\s*(.+)/i);
      const sev = line.match(/^Severity[:：]\s*(.+)/i);
      const dsc = line.match(/^Description[:：]\s*(.+)/i);
      if (cat) { if (cur?.category) parsed.push(cur); cur = { category: cat[1].trim().toLowerCase().replace(/\s+/g, "_"), severity: "medium", description: "" }; }
      if (sev && cur) cur.severity = sev[1].trim().toLowerCase();
      if (dsc && cur) cur.description = dsc[1].trim();
    }
    if (cur?.category) parsed.push(cur);
    if (parsed.length > 0) setFailures(parsed);
  };

  const save = () => {
    onAddIteration({ taskId: task.id, stage: 3, stageName: "Diagnose", iteration: task.currentIteration || 0, timestamp: new Date().toISOString(), failures });
    onAdvance();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Ask Copilot to analyse the output from Stage 2 and identify what specifically went wrong. This gives you concrete failure modes to fix in Stage 4 (Refine), rather than just re-writing the prompt blindly.
        </p>
      </div>

      <CopilotBox
        prompt={prompt}
        onResponse={parseAndSet}
        label="Paste Copilot's Failure Analysis"
        placeholder="Paste Copilot's response. It should list Category, Severity, and Description for each failure mode."
      />

      {failures.length > 0 && (
        <div>
          <Label hint="The failure modes extracted from Copilot's diagnosis. Edit or add your own observations.">Identified Failures ({failures.length})</Label>
          {failures.map((f, i) => (
            <div key={i} style={{ background: T.bg, border: `1px solid ${f.severity === "high" ? T.red + "40" : T.border}`, borderRadius: 6, padding: "10px 12px", marginBottom: 6, display: "flex", gap: 10, alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", gap: 6, marginBottom: 4 }}>
                  <span style={{ fontSize: 10, ...S.mono, color: T.accent, background: T.accentDim, padding: "1px 6px", borderRadius: 4 }}>{f.category}</span>
                  <span style={{ fontSize: 10, ...S.mono, color: f.severity === "high" ? T.red : f.severity === "medium" ? T.amber : T.muted }}>{f.severity}</span>
                </div>
                <div style={{ fontSize: 12, color: T.text, lineHeight: 1.4 }}>{f.description}</div>
              </div>
              <button onClick={() => setFailures(p => p.filter((_, j) => j !== i))} style={{ background: "none", border: "none", cursor: "pointer", color: T.muted, fontSize: 16, padding: "0 2px" }}>×</button>
            </div>
          ))}
        </div>
      )}

      {/* Manual failure entry */}
      <div>
        <Label hint="Add a failure mode manually if you spotted something Copilot missed">Add Failure Manually</Label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto 2fr auto", gap: 8 }}>
          <select value={newF.category} onChange={e => setNewF(p => ({ ...p, category: e.target.value }))} style={{ ...S.inp(), fontSize: 11 }}>
            {FAIL_CATS.map(c => <option key={c}>{c}</option>)}
          </select>
          <select value={newF.severity} onChange={e => setNewF(p => ({ ...p, severity: e.target.value }))} style={{ ...S.inp(), fontSize: 11 }}>
            {["high","medium","low"].map(s => <option key={s}>{s}</option>)}
          </select>
          <input style={S.inp()} value={newF.description} onChange={e => setNewF(p => ({ ...p, description: e.target.value }))} placeholder="Describe what went wrong…" />
          <button style={S.btn("secondary")} onClick={() => { if (newF.description) { setFailures(p => [...p, { ...newF }]); setNewF(p => ({ ...p, description: "" })); } }}>Add</button>
        </div>
      </div>

      {failures.length > 0 && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button style={S.btn()} onClick={save}>Log {failures.length} Failure(s) & Refine →</button>
        </div>
      )}
    </div>
  );
}

/* ─── Stage 4: Refine ────────────────────────────────────── */
function Stage4({ task, allIterations, onUpdateTask, onAddIteration, onAdvance }) {
  const [pasted,  setPasted]  = useState("");
  const [revised, setRevised] = useState(task.currentInstructions || task.description);

  const lastDiagnose  = [...allIterations].reverse().find(i => i.stage === 3);
  const priorRefines  = allIterations.filter(i => i.stage === 4);
  const failStr = (lastDiagnose?.failures || []).map(f => `[${f.severity?.toUpperCase()}] ${f.category}: ${f.description}`).join("\n") || "No specific failures logged.";
  const priorInstructions = priorRefines.length > 0
    ? `Previously tried instructions:\n${priorRefines.map((r, i) => `Version ${i + 1}:\n${r.revisedInstructions}`).join("\n\n")}\n\n`
    : "";

  const prompt = `You are an expert prompt engineer.

Your job is to rewrite the instructions below to fix the diagnosed failure modes. Output ONLY the complete revised instructions — no explanation, no headers, no "Here is the revised prompt:" prefix.

Task: ${task.description}

Current Instructions:
${task.currentInstructions || task.description}

${priorInstructions}Failure Modes to Fix:
${failStr}

Output only the new, complete, self-contained prompt instructions:`;

  const applyPasted = (text) => {
    setPasted(text);
    // Auto-populate the editable area with the pasted response
    if (text.trim()) setRevised(text.trim());
  };

  const save = () => {
    onUpdateTask({ ...task, currentInstructions: revised });
    onAddIteration({ taskId: task.id, stage: 4, stageName: "Refine", iteration: task.currentIteration || 0, timestamp: new Date().toISOString(), revisedInstructions: revised });
    onAdvance();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Ask Copilot to rewrite your prompt to fix the failure modes from Stage 3. Once pasted back, you can edit the result before applying it. The edited version becomes your new Condition C (active prompt).
        </p>
      </div>

      {/* Prior failures summary */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 6, padding: "10px 14px" }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: T.muted, ...S.mono, marginBottom: 6, textTransform: "uppercase" }}>Failures Being Fixed</div>
        {(lastDiagnose?.failures || []).map((f, i) => (
          <div key={i} style={{ fontSize: 11, color: T.text, marginBottom: 3 }}>• [{f.severity}] <span style={{ color: T.accent, ...S.mono }}>{f.category}</span>: {f.description}</div>
        ))}
        {!lastDiagnose?.failures?.length && <div style={{ fontSize: 11, color: T.muted }}>No failures logged in last Diagnose stage.</div>}
      </div>

      <CopilotBox
        prompt={prompt}
        onResponse={applyPasted}
        label="Paste Copilot's Revised Instructions"
        placeholder="Paste the revised prompt Copilot generated. It will automatically appear in the edit box below."
      />

      <div>
        <Label hint="Review and edit the revised instructions before applying. You have full control — Copilot's suggestion is a starting point.">
          Edit Before Applying
        </Label>
        <Hint>Make sure the instructions are complete and self-contained — a model should be able to follow them without any other context.</Hint>
        <textarea style={{ ...S.inp(true), minHeight: 160 }} value={revised} onChange={e => setRevised(e.target.value)} />
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button style={S.btn()} onClick={save} disabled={!revised.trim()}>Apply Revised Instructions & Stress-Test →</button>
      </div>
    </div>
  );
}

/* ─── Stage 5: Stress-Test ───────────────────────────────── */
function Stage5({ task, onUpdateTask, onAddIteration, onAdvance }) {
  const [response,  setResponse]  = useState("");
  const [edgeCases, setEdgeCases] = useState([]);
  const [results,   setResults]   = useState({});

  const prompt = `You are a red-teaming expert.

Your job is to generate adversarial test inputs that will expose weaknesses in a prompt's instructions.

Task: ${task.description}

Current Instructions:
${task.currentInstructions || task.description}

Generate exactly 4 adversarial test inputs. Each should:
1. Be a realistic user input (not meta-commentary about the instructions)
2. Target a specific weakness or edge case the instructions likely don't handle
3. Be varied — don't repeat the same type of challenge

Format each as:
---
Input: <the actual test input to send to Copilot>
Why challenging: <one sentence explaining the specific weakness it targets>
---`;

  const parseAndSet = (text) => {
    setResponse(text);
    const blocks = text.split(/---+/).filter(b => b.trim());
    const cases = blocks.slice(0, 4).map((b, i) => {
      const inp = b.match(/Input[:：]\s*(.+?)(?:\n|$)/);
      const why = b.match(/Why(?:\s+challenging)?[:：]\s*(.+?)(?:\n|$)/i);
      return { id: i, input: inp?.[1]?.trim() || b.trim().split("\n")[0], why: why?.[1]?.trim() || "" };
    }).filter(c => c.input);
    if (cases.length > 0) setEdgeCases(cases);
  };

  const allRated = edgeCases.length > 0 && edgeCases.every(c => results[c.id] !== undefined);

  const save = () => {
    const testResults = edgeCases.map(c => ({ input: c.input, passed: !!results[c.id] }));
    const passRate = testResults.length ? testResults.filter(r => r.passed).length / testResults.length : 0;
    const newFailures = testResults.some(r => !r.passed);
    onAddIteration({ taskId: task.id, stage: 5, stageName: "Stress-Test", iteration: task.currentIteration || 0, timestamp: new Date().toISOString(), results: testResults, passRate: +passRate.toFixed(3), newFailureModes: newFailures });
    onAdvance();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Ask Copilot to generate 4 adversarial test inputs — edge cases the new prompt might fail on. You then manually run each one in Copilot and mark whether the prompt handled it correctly. If all 4 pass, you're close to convergence.
        </p>
      </div>

      <CopilotBox
        prompt={prompt}
        onResponse={parseAndSet}
        label="Paste Copilot's Adversarial Test Cases"
        placeholder="Paste Copilot's response. The 4 test cases will be extracted automatically."
      />

      {edgeCases.length > 0 && (
        <div>
          <Label hint="For each test case: copy the Input into Copilot with your current instructions, read the output, then mark Pass or Fail.">
            Test Cases — Run Each in Copilot
          </Label>
          <Hint>Open Copilot in another window. For each input below, send it with your current instructions as the system prompt. Mark Pass if the output is acceptable, Fail if it reveals a problem.</Hint>
          {edgeCases.map(c => {
            const res = results[c.id];
            return (
              <div key={c.id} style={{ background: T.bg, border: `1px solid ${res === true ? T.green + "40" : res === false ? T.red + "40" : T.border}`, borderRadius: 8, padding: 14, marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
                  <span style={{ fontSize: 10, color: T.muted, ...S.mono }}>Test {c.id + 1}</span>
                  <button onClick={() => navigator.clipboard?.writeText(c.input)} style={S.btn("copy", true)}>📋 Copy Input</button>
                </div>
                <div style={{ fontSize: 12, color: T.textHi, lineHeight: 1.6, background: T.surface, padding: "8px 10px", borderRadius: 6, marginBottom: 8, ...S.mono }}>{c.input}</div>
                {c.why && <div style={{ fontSize: 11, color: T.muted, marginBottom: 10 }}>⚠ {c.why}</div>}
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => setResults(p => ({ ...p, [c.id]: true }))} style={{ ...S.btn(res === true ? "success" : "ghost", true), borderColor: T.green + "60" }}>✓ Pass</button>
                  <button onClick={() => setResults(p => ({ ...p, [c.id]: false }))} style={{ ...S.btn(res === false ? "danger" : "ghost", true), borderColor: T.red + "60" }}>✗ Fail</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {allRated && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button style={S.btn()} onClick={save}>
            Log Results ({edgeCases.filter(c => results[c.id]).length}/{edgeCases.length} passed) & Converge →
          </button>
        </div>
      )}
    </div>
  );
}

/* ─── Stage 6: Converge ──────────────────────────────────── */
function Stage6({ task, allIterations, onUpdateTask, onAddIteration }) {
  const stressIters = allIterations.filter(i => i.stage === 5);
  const totalIter   = task.currentIteration || 0;

  let cleanRounds = 0;
  for (const s of [...stressIters].reverse()) {
    if (!s.newFailureModes) cleanRounds++;
    else break;
  }

  const scores = allIterations.filter(i => i.stage === 2 || (i.stage === 3 && i.metricScore != null)).map(i => i.baselineScore || i.metricScore).filter(Boolean);
  const plateau = scores.length >= 3 && (Math.max(...scores.slice(-3)) - Math.min(...scores.slice(-3))) <= 5;
  const converged = cleanRounds >= 3 || totalIter >= 8 || (plateau && cleanRounds >= 2);
  const reason = cleanRounds >= 3 ? `3 consecutive clean stress-tests` : totalIter >= 8 ? `Reached max iterations (${totalIter})` : converged ? `Score plateau + ${cleanRounds} clean rounds` : "";
  const passRates = stressIters.map(s => s.passRate).filter(r => r != null);
  const latestPassRate = passRates[passRates.length - 1];

  const finish = () => {
    onAddIteration({ taskId: task.id, stage: 6, stageName: "Converge", iteration: totalIter, timestamp: new Date().toISOString(), converged: true, cleanRounds, plateau, reason });
    onUpdateTask({ ...task, currentStage: 7 });
  };

  const keepGoing = () => {
    onAddIteration({ taskId: task.id, stage: 6, stageName: "Converge", iteration: totalIter, timestamp: new Date().toISOString(), converged: false, cleanRounds, plateau });
    onUpdateTask({ ...task, currentStage: 3, currentIteration: totalIter + 1 });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ background: "#0a1a2a", border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6, ...S.mono }}>What this step does</div>
        <p style={{ fontSize: 12, color: T.text, lineHeight: 1.6, margin: 0 }}>
          Decide whether to finalize the prompt or loop back to Diagnose. Convergence criteria: 3 clean stress-tests in a row, 8 iterations total, or a score plateau. You can always override and keep going.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
        {[
          { label: "Clean Rounds",  val: `${cleanRounds}/3`,  ok: cleanRounds >= 3 },
          { label: "Iterations",    val: `${totalIter}/8`,    ok: totalIter >= 8 },
          { label: "Score Plateau", val: plateau ? "yes" : "no", ok: plateau },
        ].map(m => (
          <div key={m.label} style={{ background: T.bg, border: `1px solid ${m.ok ? T.green + "50" : T.border}`, borderRadius: 8, padding: 14, textAlign: "center" }}>
            <div style={{ fontSize: 22, fontWeight: 700, color: m.ok ? T.green : T.text, ...S.mono }}>{m.val}</div>
            <div style={{ fontSize: 10, color: T.muted, marginTop: 4, textTransform: "uppercase", letterSpacing: "0.08em" }}>{m.label}</div>
          </div>
        ))}
      </div>

      {latestPassRate != null && (
        <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.muted }}>Last stress-test pass rate</span>
          <span style={{ fontSize: 18, fontWeight: 700, color: latestPassRate >= 0.75 ? T.green : T.amber, ...S.mono }}>{Math.round(latestPassRate * 100)}%</span>
        </div>
      )}

      {converged ? (
        <div style={{ background: "#0a2a1a", border: `1px solid ${T.green}44`, borderRadius: 10, padding: 18, textAlign: "center" }}>
          <div style={{ fontSize: 20, marginBottom: 8 }}>★</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.green, marginBottom: 6 }}>Convergence criteria met</div>
          <div style={{ fontSize: 12, color: T.muted, marginBottom: 16 }}>{reason}</div>
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            <button style={S.btn("ghost")} onClick={keepGoing}>⟳ Keep Iterating</button>
            <button style={S.btn()} onClick={finish}>✓ Mark as Complete</button>
          </div>
        </div>
      ) : (
        <div style={{ background: "#1a0e08", border: `1px solid ${T.amber}33`, borderRadius: 10, padding: 18, textAlign: "center" }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.amber, marginBottom: 6 }}>Not yet converged</div>
          <div style={{ fontSize: 12, color: T.muted, marginBottom: 16 }}>Keep iterating to meet at least one convergence criterion, or finalize manually if satisfied.</div>
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            <button style={S.btn()} onClick={keepGoing}>⟳ Loop Back to Diagnose</button>
            <button style={S.btn("ghost")} onClick={finish}>Finalize Anyway</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Devset Panel ───────────────────────────────────────── */
function DevsetPanel({ devset, task, onUpdate }) {
  const [newInput, setNewInput] = useState("");

  const add = () => {
    if (!newInput.trim()) return;
    onUpdate([...devset, { id: uid(), input: newInput.trim(), addedAt: new Date().toISOString() }]);
    setNewInput("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Label hint="A devset is a collection of real test inputs for this task. Use varied examples — edge cases, typical cases, long/short inputs.">
          Development Set Inputs
        </Label>
        <Hint>
          Add at least 3–5 inputs that represent the full range of what real users might send. For summarization: paste different document types. For classification: include borderline cases. These are reused across all stages.
        </Hint>
      </div>

      {devset.map((item, i) => (
        <div key={item.id} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: "12px 14px", display: "flex", gap: 10, alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, color: T.muted, ...S.mono, marginBottom: 4 }}>Input {i + 1}</div>
            <div style={{ fontSize: 12, color: T.text, lineHeight: 1.6, ...S.mono, whiteSpace: "pre-wrap" }}>{item.input}</div>
          </div>
          <button onClick={() => onUpdate(devset.filter(d => d.id !== item.id))} style={{ background: "none", border: "none", cursor: "pointer", color: T.muted, fontSize: 16, flexShrink: 0 }}>×</button>
        </div>
      ))}

      <div>
        <Label>Add New Input</Label>
        <textarea style={{ ...S.inp(true), minHeight: 80 }} value={newInput} onChange={e => setNewInput(e.target.value)} placeholder="Paste a real example input here…" />
        <button style={{ ...S.btn(), marginTop: 8 }} onClick={add} disabled={!newInput.trim()}>+ Add Input</button>
      </div>
    </div>
  );
}

/* ─── Instructions Panel ─────────────────────────────────── */
function InstructionsPanel({ task, iterations, onUpdateTask }) {
  const [editing, setEditing] = useState(task.currentInstructions || task.description);
  const [saved,   setSaved]   = useState(false);

  const history = iterations.filter(i => i.stage === 4 && i.revisedInstructions).map(i => ({ ver: i.iteration + 1, instructions: i.revisedInstructions, ts: i.timestamp }));

  const save = () => {
    onUpdateTask({ ...task, currentInstructions: editing });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Label hint="The active instructions (Condition C) being optimized. This is what gets used in each stage.">Current Instructions (Condition C)</Label>
          <button style={S.btn(saved ? "success" : "primary", true)} onClick={save}>{saved ? "✓ Saved" : "Save"}</button>
        </div>
        <textarea style={{ ...S.inp(true), minHeight: 180 }} value={editing} onChange={e => setEditing(e.target.value)} />
      </div>

      {history.length > 0 && (
        <div>
          <Label hint="Previous versions generated during Refine stages. Click Restore to reactivate an older version.">Version History</Label>
          {history.map((h, i) => (
            <div key={i} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: "10px 14px", marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span style={{ fontSize: 10, color: T.muted, ...S.mono }}>Iteration {h.ver} · {h.ts?.slice(0, 10)}</span>
                <button style={S.btn("ghost", true)} onClick={() => { setEditing(h.instructions); }}>Restore</button>
              </div>
              <div style={{ fontSize: 11, color: "#4a6a88", lineHeight: 1.5, ...S.mono, whiteSpace: "pre-wrap", maxHeight: 80, overflowY: "auto" }}>{h.instructions}</div>
            </div>
          ))}
        </div>
      )}

      <div>
        <Label>Condition A (original)</Label>
        <div style={{ ...S.inp(), fontSize: 11, padding: "8px 12px", lineHeight: 1.6, color: T.muted, whiteSpace: "pre-wrap", minHeight: 60, borderStyle: "dashed" }}>{task.prompts?.A || "—"}</div>
      </div>
      <div>
        <Label>Condition B (alternative)</Label>
        <div style={{ ...S.inp(), fontSize: 11, padding: "8px 12px", lineHeight: 1.6, color: T.muted, whiteSpace: "pre-wrap", minHeight: 60, borderStyle: "dashed" }}>{task.prompts?.B || "—"}</div>
      </div>
    </div>
  );
}

/* ─── Stats ──────────────────────────────────────────────── */
function Stats({ tasks, iterations }) {
  const recentIters = [...iterations].reverse().slice(0, 15);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={{ fontSize: 18, fontWeight: 700, color: T.textHi }}>Statistics</h2>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10 }}>
        {tasks.map(t => {
          const taskIters = iterations.filter(i => i.taskId === t.id);
          return (
            <div key={t.id} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: 11, color: T.muted, marginBottom: 4, lineHeight: 1.4 }}>{t.description.slice(0, 60)}{t.description.length > 60 ? "…" : ""}</div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <ScorePill score={t.latestScore} large />
                <span style={{ fontSize: 10, color: T.muted, ...S.mono }}>{taskIters.length} iters</span>
              </div>
            </div>
          );
        })}
      </div>

      <div>
        <Label>Recent Activity</Label>
        {recentIters.map((it, i) => {
          const task = tasks.find(t => t.id === it.taskId);
          return (
            <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 0", borderBottom: `1px solid ${T.border}` }}>
              <StageBadge n={it.stage} status="done" />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, color: T.text }}>{it.stageName}</div>
                <div style={{ fontSize: 10, color: T.muted, marginTop: 1 }}>{task?.description?.slice(0, 50) || it.taskId}</div>
              </div>
              <div style={{ fontSize: 10, color: T.muted, ...S.mono }}>{it.timestamp?.slice(0, 10)}</div>
            </div>
          );
        })}
        {recentIters.length === 0 && <div style={{ fontSize: 12, color: T.muted }}>No activity yet.</div>}
      </div>
    </div>
  );
}
