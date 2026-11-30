import type { ChatMessage } from "./prompt.js";
import { DecisionFormatError, decisionFromText, type Decision } from "./schema.js";

export interface ModelSettings {
  endpoint: string;
  key: string;
  model?: string;
}

export interface ModelUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ModelAnswer {
  decision: Decision;
  model: string;
  finishReason: string;
  usage: ModelUsage;
  ms: number;
}

/** No usable answer: unreachable, refused, out of credit, rate-limited, or not in the fixed format. */
export class ModelUnavailable extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ModelUnavailable";
    this.status = status;
  }
}

type Fetch = typeof fetch;

interface ModelInfo {
  id: string;
  supported_parameters?: string[];
}

const TIMEOUT_MS = 25_000;
const chatRoutes = new Map<string, string>();
const modelInfo = new Map<string, ModelInfo>();

function base(endpoint: string): string {
  return endpoint.replace(/\/+$/, "").replace(/\/v1$/, "");
}

/** The model to use: the setting, else the first model the endpoint lists (read once per instance). */
async function resolveModel(s: ModelSettings, f: Fetch): Promise<ModelInfo> {
  const cacheKey = `${s.endpoint}|${s.model ?? ""}`;
  const cached = modelInfo.get(cacheKey);
  if (cached) return cached;
  let listed: ModelInfo[] = [];
  try {
    const res = await f(`${base(s.endpoint)}/v1/models`, { headers: { authorization: `Bearer ${s.key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) listed = ((await res.json()) as { data?: ModelInfo[] }).data ?? [];
  } catch {
    listed = [];
  }
  const info = s.model ? (listed.find((m) => m.id === s.model) ?? { id: s.model }) : listed[0];
  if (!info) throw new ModelUnavailable("The AI endpoint lists no model and AI_MODEL is not set.");
  modelInfo.set(cacheKey, info);
  return info;
}

/** The chat route: a full `…/chat/completions` setting as given; otherwise the OpenAI path, then the proxy path on 404. */
function candidateRoutes(endpoint: string): string[] {
  const e = endpoint.replace(/\/+$/, "");
  if (/\/chat\/completions$/.test(e)) return [e];
  const known = chatRoutes.get(e);
  if (known) return [known];
  return [`${base(e)}/v1/chat/completions`, `${base(e)}/v1/proxy/chat/completions`];
}

/**
 * One call to the plugged-in chat-completions endpoint for one decision. Any failure, including an
 * answer outside the fixed format, a refusal or a cut-off answer, becomes {@link ModelUnavailable}.
 */
export async function callModel(s: ModelSettings, messages: ChatMessage[], f: Fetch = fetch): Promise<ModelAnswer> {
  const started = Date.now();
  const info = await resolveModel(s, f);
  const supports = (p: string) => !info.supported_parameters || info.supported_parameters.includes(p);
  const body: Record<string, unknown> = { model: info.id, messages, temperature: 0, max_tokens: 400 };
  if (supports("response_format")) body.response_format = { type: "json_object" };
  if (info.supported_parameters?.includes("chat_template_kwargs")) body.chat_template_kwargs = { enable_thinking: false };

  let res: Response | undefined;
  for (const url of candidateRoutes(s.endpoint)) {
    try {
      res = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${s.key}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ModelUnavailable("The AI endpoint could not be reached.");
    }
    if (res.status !== 404) {
      chatRoutes.set(s.endpoint.replace(/\/+$/, ""), url);
      break;
    }
  }
  if (!res || !res.ok) throw new ModelUnavailable(`The AI endpoint answered HTTP ${res?.status ?? "none"}.`, res?.status);

  const json = (await res.json().catch(() => null)) as {
    model?: string;
    usage?: ModelUsage;
    choices?: Array<{ finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }>;
  } | null;
  const choice = json?.choices?.[0];
  const finishReason = choice?.finish_reason ?? "";
  if (!choice?.message || choice.message.refusal) throw new ModelUnavailable("The model refused to answer.");
  if (finishReason !== "stop") throw new ModelUnavailable(`The model stopped early (${finishReason || "no finish reason"}).`);
  try {
    const decision = decisionFromText(choice.message.content ?? "");
    return { decision, model: json?.model ?? info.id, finishReason, usage: json?.usage ?? {}, ms: Date.now() - started };
  } catch (err) {
    if (err instanceof DecisionFormatError) throw new ModelUnavailable(`The answer was not in the fixed format: ${err.message}`);
    throw err;
  }
}
