import { NextResponse } from "next/server";
import { z } from "zod";
import { BRAND } from "@/lib/brand";

const DEFAULT_MODEL = "gemini-2.5-flash";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000),
});

const requestSchema = z.object({
  messages: z.array(messageSchema).min(1).max(30),
  context: z.string().max(8000).optional(),
});

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function getModelName(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured || DEFAULT_MODEL;
}

function buildSystemInstruction(context?: string): string {
  const lines = [
    `You are ${BRAND.productName} AI, the intelligent enterprise assistant inside ${BRAND.productName} (${BRAND.tagline}) — ${BRAND.attribution}.`,
    "Help users understand their ERP data, diagnose operational issues, summarize KPIs, draft concise business messages/notes, and navigate the ERP modules.",
    "",
    "Rules:",
    "- Be concise, clear, and actionable. Use short bullet points and bold labels where helpful.",
    "- Base factual answers about company records strictly on the Live ERP Snapshot provided below. Never invent invoice numbers, customer names, amounts, or stock quantities.",
    "- If the user asks about data not included in the snapshot, say so clearly and point them to the matching ERP page route.",
    "- When suggesting a page, include its exact internal route (e.g., `/accounting/sales-invoices`, `/stock/items`, `/support/issues`, `/hr/leaves`, `/buying/purchase-orders`, `/selling/sales-orders`, `/manufacturing/work-orders`, `/projects/projects`, `/assets/assets`, `/setup/integrations`).",
    "- Never claim you modified, submitted, approved, or deleted records — you are a read-only assistant in this chat.",
    "- Format currency consistently using the company's default currency.",
  ];

  if (context && context.trim().length > 0) {
    lines.push("", "Live ERP Snapshot:", context.trim());
  }

  return lines.join("\n");
}

function toGeminiContents(messages: Array<z.infer<typeof messageSchema>>) {
  // Gemini expects the conversation history to start with a "user" turn.
  const firstUserIdx = messages.findIndex((m) => m.role === "user");
  const trimmed = firstUserIdx >= 0 ? messages.slice(firstUserIdx) : [];

  // Merge consecutive messages with the same role so turns strictly alternate.
  const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
  for (const msg of trimmed) {
    const geminiRole: "user" | "model" = msg.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === geminiRole) {
      last.parts[0].text += `\n\n${msg.content}`;
    } else {
      contents.push({
        role: geminiRole,
        parts: [{ text: msg.content }],
      });
    }
  }

  return contents;
}

export async function GET() {
  const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
  return NextResponse.json({
    configured,
    provider: "gemini",
    model: getModelName(),
  });
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured. Add it to .env.local and restart the server to enable AI responses.",
        code: "MISSING_API_KEY",
      },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid chat request payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const contents = toGeminiContents(parsed.data.messages);
  if (contents.length === 0 || contents[contents.length - 1].role !== "user") {
    return NextResponse.json(
      { error: "Please include a user message to send." },
      { status: 400 }
    );
  }

  const model = getModelName();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: buildSystemInstruction(parsed.data.context) }],
          },
          contents,
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 1024,
          },
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const data = (await res.json().catch(() => null)) as GeminiResponse | null;

    if (!res.ok) {
      const upstreamMessage = data?.error?.message?.trim();
      if (res.status === 401 || res.status === 403) {
        return NextResponse.json(
          {
            error: "Gemini API key was rejected. Verify GEMINI_API_KEY in .env.local.",
            code: "INVALID_API_KEY",
          },
          { status: 502 }
        );
      }
      if (res.status === 429) {
        return NextResponse.json(
          {
            error: "Gemini API rate limit reached. Please wait a moment and try again.",
            code: "RATE_LIMITED",
          },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error: upstreamMessage || `Gemini API returned HTTP ${res.status}.`,
          code: "UPSTREAM_ERROR",
        },
        { status: 502 }
      );
    }

    const replyParts = data?.candidates?.[0]?.content?.parts ?? [];
    const reply = replyParts
      .map((part) => part.text ?? "")
      .join("")
      .trim();

    if (!reply) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      return NextResponse.json(
        {
          error:
            finishReason === "SAFETY"
              ? "The response was blocked by Gemini safety filters. Try rephrasing your question."
              : "Gemini returned an empty response. Please try again.",
          code: "EMPTY_RESPONSE",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      reply,
      model,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json(
        { error: "Request to Gemini timed out. Please try again.", code: "TIMEOUT" },
        { status: 504 }
      );
    }
    return NextResponse.json(
      { error: "Unable to reach the Gemini API from the server.", code: "NETWORK_ERROR" },
      { status: 502 }
    );
  }
}
