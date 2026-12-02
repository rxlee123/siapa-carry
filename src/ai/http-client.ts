/**
 * The Anthropic-compatible Messages API provider (Ticket 05).
 *
 * Works against any server that speaks the Messages format: ILMU
 * (AI_BASE_URL/AI_API_KEY, model from AI_MODEL) and Santai's broker
 * (SANTAI_AI_BASE_URL/SANTAI_AI_TOKEN, which ignores the model). Uses `fetch`
 * only — no SDK — so tests inject a fake fetch.
 */
import { AI_MAX_TOKENS, AI_TIMEOUT_MS, AiError, draftedTasksSchema, type AiClient, type DraftedTask, type DraftInput, type ImageMime } from "./index.ts";
import { DRAFT_SYSTEM_PROMPT, READ_IMAGE_SYSTEM_PROMPT, draftUserPrompt } from "./prompts.ts";

export type HttpAiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel: string;
  /** Injected in tests; the real client passes nothing and uses global fetch. */
  fetch?: typeof fetch;
};

type MessagesReply = {
  content?: Array<{ type?: string; text?: string }>;
};

/**
 * Builds the client for either provider. Callers wire the model settings:
 * ILMU reads AI_MODEL/AI_VISION_MODEL; Santai's broker ignores the model, so
 * any non-empty placeholder satisfies the wire format.
 */
export function createHttpAiClient(config: HttpAiConfig): AiClient {
  const doFetch = config.fetch ?? fetch;
  const base = config.baseUrl.replace(/\/+$/, "");

  async function postMessage(body: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    // The route layer enforces the same deadline; this guard is the client's own.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new AiError("timeout", "The request timed out.")), AI_TIMEOUT_MS);
    const onOuterAbort = () => controller.abort(signal!.reason);
    signal?.addEventListener("abort", onOuterAbort);
    try {
      let res: Response;
      try {
        res = await doFetch(`${base}/v1/messages`, {
          method: "POST",
          headers: {
            "x-api-key": config.apiKey,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify({ ...body, max_tokens: AI_MAX_TOKENS }),
          signal: controller.signal,
        });
      } catch (error) {
        if (signal?.aborted || controller.signal.aborted) throw new AiError("timeout", "The request was aborted.");
        throw new AiError("upstream", `The AI request could not be sent: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!res.ok) throw mapHttpError(res.status, res.headers.get("x-ilmu-error-code"));
      let reply: MessagesReply;
      try {
        reply = await res.json() as MessagesReply;
      } catch {
        throw new AiError("upstream", "The AI reply was not valid JSON.");
      }
      const text = (reply.content ?? [])
        .filter((block) => typeof block.text === "string")
        .map((block) => block.text)
        .join("");
      if (!text) throw new AiError("upstream", "The AI reply had no text.");
      return text;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);
    }
  }

  function parseTasks(reply: string): DraftedTask[] {
    let parsed: unknown;
    try {
      parsed = parseReplyJson(reply);
    } catch {
      return [];
    }
    // The instructed shape is { "tasks": [...] }; tolerate a bare array too.
    const tasks = parsed && typeof parsed === "object" && !Array.isArray(parsed) && "tasks" in parsed
      ? (parsed as { tasks: unknown }).tasks
      : parsed;
    const result = draftedTasksSchema.safeParse(tasks);
    return result.success ? result.data : [];
  }

  async function draftTasks(input: DraftInput, signal?: AbortSignal): Promise<DraftedTask[]> {
    // One retry when the reply fails the schema; after that it is a bad_output.
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await postMessage(
        {
          model: config.model,
          system: DRAFT_SYSTEM_PROMPT,
          messages: [{ role: "user", content: draftUserPrompt(input) }],
        },
        signal,
      );
      const tasks = parseTasks(reply);
      if (tasks.length > 0) return tasks;
    }
    throw new AiError("bad_output", "The AI reply was not a valid task list.");
  }

  async function readImage(bytes: Uint8Array, mime: ImageMime, signal?: AbortSignal): Promise<string> {
    // PDFs go as a document block; images as base64 image blocks.
    const block = mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: mime, data: toBase64(bytes) } }
      : { type: "image", source: { type: "base64", media_type: mime, data: toBase64(bytes) } };
    return postMessage(
      {
        model: config.visionModel,
        system: READ_IMAGE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: [block] }],
      },
      signal,
    );
  }

  return { available: true, draftTasks, readImage };
}

/** Maps Messages API failures to the AiErrorKind contract in src/ai/index.ts. */
function mapHttpError(status: number, errorCode: string | null): AiError {
  const kind = errorKind(status, errorCode);
  return new AiError(kind, `The AI provider replied with status ${status}${errorCode ? ` (${errorCode})` : ""}.`);
}

function errorKind(status: number, errorCode: string | null): AiError["kind"] {
  if (status === 401 || status === 403) return "unavailable";
  if (status === 429) {
    if (errorCode === "billing.token_quota_exhausted") return "no_credit";
    return "rate_limited";
  }
  if (status === 402) return "no_credit";
  return "upstream";
}

/** Parses a reply that is plain JSON, optionally fenced with ```json ... ```. */
function parseReplyJson(reply: string): unknown {
  let text = reply.trim();
  if (text.startsWith("```")) {
    const firstBreak = text.indexOf("\n");
    if (firstBreak !== -1) {
      text = text.slice(firstBreak + 1).replace(/```\s*$/, "").trim();
    }
  }
  return JSON.parse(text);
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
