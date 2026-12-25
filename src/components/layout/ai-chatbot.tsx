"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  KeyRound,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { buildErpChatContext } from "@/lib/ai/context";
import { useErp } from "@/lib/store/erp-store";
import { useAuth } from "@/lib/store/auth-store";
import { cn } from "@/lib/utils";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  error?: boolean;
  code?: string;
}

interface ChatStatus {
  checked: boolean;
  configured: boolean;
  model: string;
}

const STORAGE_KEY = "neticks_ai_chat_history_v1";
const INTERNAL_ROUTE_RE = /(\/(?:dashboard|accounting|selling|buying|stock|manufacturing|assets|hr|projects|support|setup)(?:\/[a-z0-9-]+)*)/g;

function createId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getSuggestedPrompts(pathname: string): string[] {
  if (pathname.startsWith("/accounting")) {
    return [
      "Summarize overdue sales & purchase invoices",
      "What is my total AR vs AP outstanding?",
      "Draft a polite payment reminder email",
      "Which modules need urgent attention?",
    ];
  }
  if (pathname.startsWith("/stock")) {
    return [
      "Which items are low or out of stock?",
      "Summarize warehouse & inventory status",
      "Which items should we reorder first?",
      "Give me an executive ERP snapshot",
    ];
  }
  if (pathname.startsWith("/support")) {
    return [
      "Show urgent support tickets and SLA risks",
      "Draft a customer update for an open ticket",
      "Summarize overall ERP health right now",
      "Any overdue invoices linked to support accounts?",
    ];
  }
  if (pathname.startsWith("/hr")) {
    return [
      "List pending leave applications",
      "Summarize headcount and HR status",
      "Give me an executive ERP snapshot",
      "What tasks or approvals need action today?",
    ];
  }
  return [
    "Give me an executive ERP snapshot",
    "Summarize overdue invoices",
    "Which items are low on stock?",
    "Show urgent support tickets",
  ];
}

function renderInline(text: string, onNavigate?: () => void): React.ReactNode[] {
  // Tokenize **bold**, `code`, and internal /module routes safely with React elements.
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\/(?:dashboard|accounting|selling|buying|stock|manufacturing|assets|hr|projects|support|setup)(?:\/[a-z0-9-]+)*)/g;
  const parts = text.split(pattern);

  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--foreground)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      if (new RegExp(`^${INTERNAL_ROUTE_RE.source}$`).test(inner)) {
        return (
          <Link
            key={idx}
            href={inner}
            onClick={onNavigate}
            className="inline-flex items-center rounded bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--primary)] hover:underline"
          >
            {inner}
          </Link>
        );
      }
      return (
        <code
          key={idx}
          className="rounded bg-[var(--surface-muted)] px-1 py-0.5 font-mono text-[11px] text-[var(--foreground)]"
        >
          {inner}
        </code>
      );
    }
    if (new RegExp(`^${INTERNAL_ROUTE_RE.source}$`).test(part)) {
      return (
        <Link
          key={idx}
          href={part}
          onClick={onNavigate}
          className="font-medium text-[var(--primary)] underline decoration-[var(--primary)]/40 underline-offset-2 hover:decoration-[var(--primary)]"
        >
          {part}
        </Link>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedMessage({
  content,
  onNavigate,
}: {
  content: string;
  onNavigate?: () => void;
}) {
  const blocks = content.split(/\n{2,}/);

  return (
    <div className="space-y-2 text-[13px] leading-relaxed">
      {blocks.map((block, bIdx) => {
        const lines = block.split("\n").filter((l) => l.trim().length > 0);
        if (lines.length === 0) return null;

        const isBulletList = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const isNumberList = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));

        if (isBulletList) {
          return (
            <ul key={bIdx} className="list-disc space-y-1 pl-4">
              {lines.map((line, lIdx) => (
                <li key={lIdx}>{renderInline(line.replace(/^\s*[-*•]\s+/, ""), onNavigate)}</li>
              ))}
            </ul>
          );
        }

        if (isNumberList) {
          return (
            <ol key={bIdx} className="list-decimal space-y-1 pl-4">
              {lines.map((line, lIdx) => (
                <li key={lIdx}>{renderInline(line.replace(/^\s*\d+[.)]\s+/, ""), onNavigate)}</li>
              ))}
            </ol>
          );
        }

        return (
          <div key={bIdx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const headingMatch = line.match(/^#{1,3}\s+(.*)$/);
              if (headingMatch) {
                return (
                  <p key={lIdx} className="font-semibold text-[var(--foreground)]">
                    {renderInline(headingMatch[1], onNavigate)}
                  </p>
                );
              }
              return (
                <p key={lIdx} className="whitespace-pre-wrap">
                  {renderInline(line, onNavigate)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function AiChatbot({
  open,
  onToggle,
  onClose,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const { db } = useErp();
  const { user } = useAuth();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<ChatStatus>({
    checked: false,
    configured: true,
    model: "gemini-2.5-flash",
  });
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hydratedRef = useRef(false);

  const suggestions = useMemo(() => getSuggestedPrompts(pathname), [pathname]);

  // Restore session conversation history
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed)) {
          setMessages(parsed.slice(-30));
        }
      }
    } catch {
      // Ignore storage errors
    } finally {
      hydratedRef.current = true;
    }
  }, []);

  // Persist conversation history per session
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Ignore storage errors
    }
  }, [messages]);

  // Check Gemini API configuration status when widget opens
  useEffect(() => {
    if (!open || status.checked) return;
    let cancelled = false;
    fetch("/api/chat")
      .then((res) => res.json())
      .then((data: { configured?: boolean; model?: string }) => {
        if (cancelled) return;
        setStatus({
          checked: true,
          configured: Boolean(data.configured),
          model: data.model || "gemini-2.5-flash",
        });
      })
      .catch(() => {
        if (cancelled) return;
        setStatus((prev) => ({ ...prev, checked: true }));
      });
    return () => {
      cancelled = true;
    };
  }, [open, status.checked]);

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading, open]);

  // Focus input when opened
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Escape closes the widget
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || loading) return;

      setLastFailedPrompt(null);
      setInput("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }

      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: text,
        createdAt: Date.now(),
      };

      const historyForApi = [...messages, userMsg]
        .filter((m) => !m.error)
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg]);
      setLoading(true);

      try {
        const context = buildErpChatContext(db, pathname, user.fullName, user.role);
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: historyForApi, context }),
        });

        const data = (await res.json().catch(() => null)) as {
          reply?: string;
          error?: string;
          code?: string;
          model?: string;
        } | null;

        if (!res.ok || !data?.reply) {
          const code = data?.code;
          if (code === "MISSING_API_KEY") {
            setStatus((prev) => ({ ...prev, checked: true, configured: false }));
          }
          setLastFailedPrompt(text);
          setMessages((prev) => [
            ...prev,
            {
              id: createId(),
              role: "assistant",
              content: data?.error || "Unable to get a response from Gemini right now.",
              createdAt: Date.now(),
              error: true,
              code,
            },
          ]);
          return;
        }

        setStatus((prev) => ({
          checked: true,
          configured: true,
          model: data.model || prev.model,
        }));

        setMessages((prev) => [
          ...prev,
          {
            id: createId(),
            role: "assistant",
            content: data.reply!,
            createdAt: Date.now(),
          },
        ]);
      } catch {
        setLastFailedPrompt(text);
        setMessages((prev) => [
          ...prev,
          {
            id: createId(),
            role: "assistant",
            content: "Network error while contacting the AI assistant. Please try again.",
            createdAt: Date.now(),
            error: true,
            code: "NETWORK_ERROR",
          },
        ]);
      } finally {
        setLoading(false);
      }
    },
    [db, loading, messages, pathname, user.fullName, user.role]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  const handleRetry = () => {
    if (!lastFailedPrompt || loading) return;
    const retryText = lastFailedPrompt;
    setMessages((prev) => {
      // Remove the trailing error + duplicate user turn before resending cleanly.
      const copy = [...prev];
      if (copy.length > 0 && copy[copy.length - 1].error) copy.pop();
      if (
        copy.length > 0 &&
        copy[copy.length - 1].role === "user" &&
        copy[copy.length - 1].content === retryText
      ) {
        copy.pop();
      }
      return copy;
    });
    void sendMessage(retryText);
  };

  const handleClear = () => {
    setMessages([]);
    setLastFailedPrompt(null);
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const handleNavigate = () => {
    if (typeof window !== "undefined" && window.innerWidth < 640) {
      onClose();
    }
  };

  return (
    <div className="no-print">
      {/* Floating launcher button */}
      {!open && (
        <button
          type="button"
          onClick={onToggle}
          aria-label="Open NETICKS AI Assistant"
          title="Ask NETICKS AI (Ctrl+J)"
          className="group fixed bottom-5 right-5 z-40 flex h-12 items-center gap-2 rounded-full px-4 text-sm font-semibold text-white shadow-lg shadow-fuchsia-900/25 transition-all hover:scale-[1.03] hover:shadow-xl active:scale-[0.98] cursor-pointer"
          style={{ background: "var(--primary-gradient)" }}
        >
          <Sparkles className="h-4.5 w-4.5 transition-transform group-hover:rotate-12" />
          <span className="hidden sm:inline">Ask AI</span>
        </button>
      )}

      {/* Floating chat panel */}
      {open && (
        <section
          role="dialog"
          aria-label={`${BRAND.productName} AI Assistant`}
          className={cn(
            "fixed bottom-4 right-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl shadow-slate-950/20 dark:shadow-black/50 transition-all duration-200 animate-page-in",
            expanded
              ? "h-[min(740px,calc(100dvh-2rem))] w-[min(560px,calc(100vw-2rem))]"
              : "h-[min(560px,calc(100dvh-2rem))] w-[min(395px,calc(100vw-2rem))]"
          )}
        >
          {/* Header */}
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-4 py-3 text-white"
            style={{ background: "var(--primary-gradient)" }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/18 backdrop-blur-xs">
                <Bot className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-sm font-semibold leading-tight">
                    {BRAND.productName} AI
                  </h2>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium",
                      status.configured
                        ? "bg-white/20 text-white"
                        : "bg-amber-300/90 text-amber-950"
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        status.configured ? "bg-emerald-300" : "bg-amber-700"
                      )}
                    />
                    {status.configured ? "Gemini" : "Setup"}
                  </span>
                </div>
                <p className="truncate text-[10.5px] text-white/80">
                  {BRAND.company} • Read-only ERP Assistant
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  title="Clear conversation"
                  aria-label="Clear conversation"
                  className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                title={expanded ? "Compact view" : "Expand view"}
                aria-label={expanded ? "Compact view" : "Expand view"}
                className="hidden sm:inline-flex rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white cursor-pointer"
              >
                {expanded ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                title="Close (Esc)"
                aria-label="Close AI assistant"
                className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {/* Setup banner when GEMINI_API_KEY is missing */}
          {status.checked && !status.configured && (
            <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-[11.5px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">Gemini API key not configured</p>
                  <p className="text-amber-800/90 dark:text-amber-300/90">
                    Add <code className="rounded bg-amber-200/60 px-1 py-0.5 font-mono text-[10.5px] dark:bg-amber-900/60">GEMINI_API_KEY=your_key</code> to{" "}
                    <code className="rounded bg-amber-200/60 px-1 py-0.5 font-mono text-[10.5px] dark:bg-amber-900/60">.env.local</code> and restart the server.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Message list */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 bg-[var(--background)]/40"
          >
            {messages.length === 0 ? (
              <div className="flex h-full flex-col justify-between gap-4">
                <div className="mt-2 space-y-2 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent)] text-[var(--primary)]">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">
                    How can I help with {BRAND.productName}?
                  </h3>
                  <p className="mx-auto max-w-[290px] text-xs leading-relaxed text-[var(--muted)]">
                    Ask about invoices, low stock, urgent tickets, projects, or HR — powered by Gemini using a live snapshot of your workspace.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Try asking
                  </p>
                  <div className="grid gap-1.5">
                    {suggestions.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={loading}
                        onClick={() => void sendMessage(prompt)}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--accent)]/40 disabled:opacity-50 cursor-pointer"
                      >
                        <span className="truncate">{prompt}</span>
                        <Sparkles className="h-3 w-3 shrink-0 text-[var(--primary)] opacity-75" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user";
                return (
                  <div
                    key={msg.id}
                    className={cn("flex gap-2", isUser ? "justify-end" : "justify-start")}
                  >
                    {!isUser && (
                      <div
                        className={cn(
                          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                          msg.error
                            ? "bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400"
                            : "bg-[var(--accent)] text-[var(--primary)]"
                        )}
                      >
                        {msg.error ? (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        ) : (
                          <Bot className="h-3.5 w-3.5" />
                        )}
                      </div>
                    )}
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl px-3.5 py-2.5",
                        isUser
                          ? "rounded-br-sm text-white shadow-xs"
                          : msg.error
                            ? "rounded-bl-sm border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
                            : "rounded-bl-sm border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                      )}
                      style={isUser ? { background: "var(--primary-gradient)" } : undefined}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap text-[13px] leading-relaxed">
                          {msg.content}
                        </p>
                      ) : (
                        <FormattedMessage content={msg.content} onNavigate={handleNavigate} />
                      )}

                      {msg.error && lastFailedPrompt && msg.id === messages[messages.length - 1]?.id && (
                        <button
                          type="button"
                          onClick={handleRetry}
                          className="mt-2 inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200 dark:hover:bg-rose-900 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {loading && (
              <div className="flex items-start gap-2">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--primary)]">
                  <Bot className="h-3.5 w-3.5" />
                </div>
                <div className="rounded-2xl rounded-bl-sm border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 shadow-xs">
                  <div className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--primary)] [animation-delay:-0.25s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--primary)] [animation-delay:-0.12s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--primary)]" />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Input composer */}
          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <div className="flex items-end gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2 focus-within:border-[var(--primary)]/60 focus-within:bg-[var(--surface)] transition-colors">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 104)}px`;
                }}
                onKeyDown={handleKeyDown}
                placeholder="Ask about invoices, stock, tickets..."
                disabled={loading}
                className="max-h-[104px] flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted)] focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                aria-label="Send message"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white transition-all hover:opacity-90 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                style={{ background: "var(--primary-gradient)" }}
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between px-0.5 text-[10px] text-[var(--muted)]">
              <span>Enter to send • Shift+Enter for newline</span>
              <span className="truncate max-w-[140px]">Ctrl+J • {status.model}</span>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
