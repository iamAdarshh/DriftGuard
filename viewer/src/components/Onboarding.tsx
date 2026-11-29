import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { repoName, short } from "../lib/format";
import { draftProfile, errorMessage, getProfileRun, profileKey, startProfileRun } from "../lib/onboarding";
import type { Guidance, OnboardingRun } from "../lib/onboarding";
import type { Repo } from "../lib/types";

export interface ApprovedProfile {
  guidance: Guidance;
  run?: OnboardingRun;
}

const sections = [
  { key: "domainNotes", title: "Domain notes", item: "domain note" },
  { key: "suggestedRules", title: "Suggested rules", item: "suggested rule" },
  { key: "reviewFocus", title: "Review focus", item: "review priority" },
] as const;

type Section = (typeof sections)[number]["key"];
type EditorFields = Record<Section, { id: number; text: string }[]>;
const empty: Guidance = { domainNotes: [], suggestedRules: [], reviewFocus: [] };
const maxItems = 4;
const maxLength = 200;
const contextLength = 1000;

function focusAfterEdit(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

function editorFields(guidance: Guidance): EditorFields {
  const items = (section: Section) => guidance[section].map((text, id) => ({ id, text }));
  return {
    domainNotes: items("domainNotes"),
    suggestedRules: items("suggestedRules"),
    reviewFocus: items("reviewFocus"),
  };
}

function approvedGuidance(fields: EditorFields): Guidance {
  const lines = (section: Section) => fields[section].map(({ text }) => text.trim()).filter(Boolean);
  return {
    domainNotes: lines("domainNotes"),
    suggestedRules: lines("suggestedRules"),
    reviewFocus: lines("reviewFocus"),
  };
}

function ProfileEditor({
  repo,
  initial,
  onApprove,
}: {
  repo: Repo;
  initial?: Guidance;
  onApprove: (guidance: Guidance) => void;
}) {
  const [context, setContext] = useState("");
  const [fields, setFields] = useState<EditorFields | null>(() => (initial ? editorFields(initial) : null));
  const [suggesting, setSuggesting] = useState(false);
  const [problem, setProblem] = useState("");
  const active = useRef<AbortController | null>(null);
  const nextId = useRef(maxItems);
  const review = useRef<HTMLDivElement>(null);
  const [drafted, setDrafted] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (drafted) review.current?.focus();
  }, [drafted]);

  async function suggest() {
    const controller = new AbortController();
    active.current = controller;
    setSuggesting(true);
    setProblem("");
    setDrafted(false);
    try {
      const result = await draftProfile(repo, context.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setFields(editorFields(result.guidance));
      setDrafted(true);
    } catch (error) {
      if (!controller.signal.aborted) setProblem(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setSuggesting(false);
    }
  }

  function update(section: Section, id: number, text: string) {
    setFields(
      (current) =>
        current && {
          ...current,
          [section]: current[section].map((item) => (item.id === id ? { ...item, text } : item)),
        },
    );
  }

  function remove(section: Section, id: number) {
    setFields(
      (current) =>
        current && {
          ...current,
          [section]: current[section].filter((item) => item.id !== id),
        },
    );
    focusAfterEdit(`onboarding-add-${section}`);
  }

  function add(section: Section) {
    const id = nextId.current++;
    setFields(
      (current) =>
        current && {
          ...current,
          [section]: [...current[section], { id, text: "" }],
        },
    );
    focusAfterEdit(`onboarding-${section}-${id}`);
  }

  const guidance = fields ? approvedGuidance(fields) : empty;
  const ready = sections.some(({ key }) => guidance[key].length > 0);

  return (
    <div className="onboarding-editor">
      <div className="onboarding-field">
        <label htmlFor="onboarding-context">Context for the AI</label>
        <textarea
          id="onboarding-context"
          rows={3}
          value={context}
          onChange={(e) => setContext(e.target.value)}
          maxLength={contextLength}
          placeholder="For example, payroll and benefits are separate domains. Focus on dependencies between them."
          aria-describedby="onboarding-context-help"
          disabled={suggesting}
        />
        <p className="meta" id="onboarding-context-help">
          Anything you enter here is sent to the AI when you request suggestions.
        </p>
      </div>
      <div className="onboarding-actions">
        <button className="btn" type="button" disabled={suggesting || !context.trim()} onClick={() => void suggest()}>
          Suggest guidance
        </button>
        {!fields && (
          <button
            className="btn"
            type="button"
            disabled={suggesting}
            onClick={() => {
              setFields(editorFields(empty));
              setDrafted(true);
            }}
          >
            Enter guidance manually
          </button>
        )}
        {suggesting && (
          <p className="meta" role="status">
            Drafting suggestions…
          </p>
        )}
      </div>
      {problem && (
        <p className="onboarding-problem" role="alert">
          <CircleAlert size={16} aria-hidden="true" />
          {problem}
        </p>
      )}
      {fields && (
        <div className="onboarding-review" ref={review} tabIndex={-1}>
          <h3>Review guidance</h3>
          <p className="meta">
            Edit or remove suggestions before approving. Suggested rules guide the AI judgement. Existing project rules
            still govern what DriftGuard checks.
          </p>
          <div className="onboarding-guidance">
            {sections.map(({ key, title, item }) => (
              <fieldset disabled={suggesting} key={key}>
                <legend>{title}</legend>
                {fields[key].map(({ id, text }, index) => (
                  <div className="onboarding-item" key={id}>
                    <textarea
                      id={`onboarding-${key}-${id}`}
                      rows={2}
                      maxLength={maxLength}
                      value={text}
                      aria-label={`${title} ${index + 1}`}
                      onChange={(e) => update(key, id, e.target.value)}
                    />
                    <button
                      className="btn xs"
                      type="button"
                      aria-label={`Remove ${item} ${index + 1}`}
                      onClick={() => remove(key, id)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  id={`onboarding-add-${key}`}
                  className="btn xs"
                  type="button"
                  disabled={fields[key].length >= maxItems}
                  onClick={() => add(key)}
                >
                  Add {item}
                </button>
              </fieldset>
            ))}
          </div>
          <button
            className="btn primary"
            type="button"
            disabled={suggesting || !ready}
            onClick={() => onApprove(guidance)}
          >
            Use this profile
          </button>
        </div>
      )}
    </div>
  );
}

export function Onboarding({
  repos,
  profiles,
  onApprove,
  onSkip,
}: {
  repos: Repo[];
  profiles: Readonly<Record<string, ApprovedProfile>>;
  onApprove: (repo: Repo, guidance: Guidance) => void;
  onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState("");
  const repo = repos.find((r) => r.id === selection) ?? repos[0];
  const panel = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (open) picker.current?.focus();
  }, [open]);
  if (!repo) return null;

  return (
    <section
      className="onboarding"
      aria-labelledby="onboarding-title"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          setOpen(false);
          panel.current?.focus();
        }
      }}
    >
      <div className="onboarding-head">
        <div>
          <h2 id="onboarding-title">
            Customize with AI <span className="meta">Optional</span>
          </h2>
          <p className="meta">Add domain context and review priorities to a repository’s AI report.</p>
        </div>
        <div className="onboarding-actions">
          <button
            className="btn"
            type="button"
            onClick={() => {
              setOpen(false);
              onSkip();
            }}
          >
            Use defaults
          </button>
          <button
            className="btn primary"
            type="button"
            aria-expanded={open}
            aria-controls="onboarding-settings"
            ref={panel}
            onClick={() => setOpen(!open)}
          >
            {open ? "Close setup" : "Customize with AI"}
          </button>
        </div>
      </div>
      <div className="onboarding-settings" id="onboarding-settings" hidden={!open}>
        {open && (
          <>
            <div className="onboarding-field">
              <label htmlFor="onboarding-repo">Repository and pinned commit</label>
              <select id="onboarding-repo" ref={picker} value={repo.id} onChange={(e) => setSelection(e.target.value)}>
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {repoName(r)} · {short(r.sha)}
                  </option>
                ))}
              </select>
            </div>
            <ProfileEditor
              key={profileKey(repo)}
              repo={repo}
              initial={profiles[profileKey(repo)]?.guidance}
              onApprove={(guidance) => {
                onApprove(repo, guidance);
                setOpen(false);
                panel.current?.focus();
              }}
            />
          </>
        )}
      </div>
    </section>
  );
}

export function ProfileRunActions({
  repo,
  profile,
  onRun,
}: {
  repo: Repo;
  profile: ApprovedProfile;
  onRun: (guidance: Guidance, run: OnboardingRun) => void;
}) {
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState("");
  const [pollProblem, setPollProblem] = useState("");
  const [pollVersion, setPollVersion] = useState(0);
  const run = profile.run;
  const runId = run?.id;
  const pending = run?.state === "queued" || run?.state === "running";
  const onStatus = useEffectEvent((guidance: Guidance, result: OnboardingRun) => onRun(guidance, result));

  useEffect(() => {
    if (!runId || !pending) return;
    const controller = new AbortController();
    let timer: number;
    async function poll(id: string) {
      try {
        const result = await getProfileRun(id, controller.signal);
        if (controller.signal.aborted) return;
        onStatus(profile.guidance, result);
        if (result.state === "queued" || result.state === "running")
          timer = window.setTimeout(() => void poll(id), 1200);
      } catch (error) {
        if (!controller.signal.aborted) setPollProblem(errorMessage(error));
      }
    }
    void poll(runId);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [pending, pollVersion, profile.guidance, runId]);

  async function start() {
    setStarting(true);
    setStartProblem("");
    setPollProblem("");
    try {
      onRun(profile.guidance, await startProfileRun(repo, profile.guidance));
    } catch (error) {
      setStartProblem(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  const failure =
    startProblem || pollProblem || (run?.state === "error" ? run.message || "The run could not finish." : "");
  const label = starting
    ? "Starting run…"
    : run?.state === "queued"
      ? "Run queued"
      : run?.state === "running"
        ? "Analysis running"
        : run?.state === "ready"
          ? "Customized report ready"
          : "Profile ready";
  const Icon = starting || pending ? Clock : CircleCheck;
  return (
    <div className="onboarding-run">
      <p className="meta onboarding-status" role="status">
        <Icon size={16} aria-hidden="true" />
        {label}
      </p>
      {run?.state === "ready" && (
        <a className="btn sm" href={`#/${repo.id}/report?run=${encodeURIComponent(run.id)}`}>
          Open customized report
        </a>
      )}
      {run?.state === "ready" && run.message && (
        <p className="meta" role="status">
          {run.message}
        </p>
      )}
      {(!run || run.state === "error") && (
        <button className="btn sm" type="button" disabled={starting} onClick={() => void start()}>
          {failure ? "Retry run" : "Run with profile"}
        </button>
      )}
      {pollProblem && (
        <button
          className="btn sm"
          type="button"
          onClick={() => {
            setPollProblem("");
            setPollVersion((version) => version + 1);
          }}
        >
          Check run status
        </button>
      )}
      {failure && (
        <p className="onboarding-problem" role="alert">
          <CircleAlert size={16} aria-hidden="true" />
          {failure}
        </p>
      )}
    </div>
  );
}
