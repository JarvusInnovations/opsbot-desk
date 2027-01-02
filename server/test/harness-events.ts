/*
 * What Claude Code gives a hook on stdin, in the shape its documentation has and version 2.1.358 sent.
 * Everything in it is made up. https://code.claude.com/docs/en/hooks
 */

export const WORKER = "a1b2c3d4e5f607182";
export const SHELL = "bq7w2k9xz";

const common = (hook_event_name: string) => ({
  session_id: "0b7f4c1e-0000-4000-8000-000000000001",
  transcript_path: "/home/sam/.claude/projects/-work-app/0b7f4c1e.jsonl",
  cwd: "/work/app",
  prompt_id: "0b7f4c1e-0000-4000-8000-000000000002",
  permission_mode: "auto",
  hook_event_name,
});
const inWorker = { agent_id: WORKER, agent_type: "general-purpose" };

export const self = {
  id: WORKER,
  type: "subagent",
  status: "running",
  description: "Build the attachment viewers",
  agent_type: "general-purpose",
};
export const shell = {
  id: SHELL,
  type: "shell",
  status: "running",
  description: "Full test run",
  command: "bun test",
};
/** Started by the session, or by another subagent. */
export const foreign = { ...shell, id: "bforeign1", description: "Someone else's server" };

export const step = {
  ...common("PreToolUse"),
  ...inWorker,
  tool_name: "Bash",
  tool_input: { command: "bun test", description: "Full test run", run_in_background: true },
  tool_use_id: "toolu_01",
};
export const started = { ...common("SubagentStart"), ...inWorker };
export const stopped = (agent_transcript_path: string, ...tasks: object[]) => ({
  ...common("SubagentStop"),
  ...inWorker,
  stop_hook_active: false,
  agent_transcript_path,
  last_assistant_message: "PRIVATE",
  background_tasks: [self, ...tasks],
  session_crons: [],
});
export const reported = {
  ...common("PostToolUse"),
  ...inWorker,
  tool_name: "SubagentHandback",
  tool_input: { message: "PRIVATE" },
  tool_response: { success: true, message: "Report delivered to your caller." },
  tool_use_id: "toolu_02",
};
const sent = (tool_response: object) => ({
  ...common("PostToolUse"),
  tool_name: "SendMessage",
  tool_input: { to: "viewers", summary: "One more thing", message: "PRIVATE" },
  tool_response,
  tool_use_id: "toolu_03",
});
/** To one that had ended, and to one that runs. */
export const resumed = sent({
  success: true,
  message: "Resuming agent a1b2c3d",
  resumedAgentId: WORKER,
  pin: { id: WORKER, name: WORKER, ref: "0a1b2c" },
});
export const queued = sent({
  success: true,
  message: "Message queued for delivery.",
  queuedForAgent: true,
  pin: { id: WORKER, name: WORKER, ref: "0a1b2c" },
});
export const refused = sent({ success: false, message: "No agent has that name." });
export const killed = (task_id = WORKER, task_type = "local_agent") => ({
  ...common("PostToolUse"),
  tool_name: "TaskStop",
  tool_input: { task_id },
  tool_response: { message: "Successfully stopped task", task_id, task_type, command: "PRIVATE" },
  tool_use_id: "toolu_04",
});
export const died = {
  ...common("StopFailure"),
  ...inWorker,
  error: "rate_limit",
  error_details: "PRIVATE",
  last_assistant_message: "API Error: PRIVATE",
};
export const sessionStopped = (...tasks: object[]) => ({
  ...common("Stop"),
  stop_hook_active: false,
  last_assistant_message: "PRIVATE",
  background_tasks: tasks,
  session_crons: [],
});
export const sessionEnded = (reason: string) => ({ ...common("SessionEnd"), reason });

/** Lines of a subagent's transcript in which it started a shell, and only names another. */
export const TRANSCRIPT = [
  { agentId: WORKER, type: "user", toolUseResult: { stdout: "", backgroundTaskId: SHELL } },
  {
    agentId: WORKER,
    type: "user",
    toolUseResult: { stdout: `{"backgroundTaskId":"${foreign.id}"}` },
  },
]
  .map((line) => JSON.stringify(line))
  .join("\n");
