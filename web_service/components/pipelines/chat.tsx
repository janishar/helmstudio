"use client";
// The director's chat (docs/mock/DirectorChat.dc.html's aside, plan 16.4 Chat): the batch's messages oldest first, the
// director's state, each director message's tool calls collapsed, notices (a rejected row's reason, a cap) in the
// warning tone, and the composer. Live from the batch's events (`chat`, and `batch` for the state). Every message is
// rendered as text: React escapes it, nothing is parsed as HTML. Plan 62 PD6: the header, the thread and the composer.
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import { Mod, openMenu } from "@/components/context-menu";
import { EmptyState, ErrorNote } from "@/components/kit";
import { followBatch } from "@/components/pipelines/pipelines";
import { api, message, ok, type S } from "@/lib/api";
import {
  addMessage,
  callLine,
  chatClosed,
  directorState,
  withDirector,
  type ChatView,
} from "@/lib/chat";
import { TextArea } from "@/components/expand-text";

const TONE: Record<S<"BatchDirector">["state"], string> = {
  idle: "st",
  waiting: "st st-wait",
  thinking: "st st-run",
  off: "st text-t2",
};

/** The batch's chat, loaded once `batchId` names a batch whose pipeline has a director, and kept live. */
export function useChat(batchId: string | null) {
  const [view, setView] = useState<ChatView | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!batchId) return;
    try {
      const p = await ok(
        api.GET("/v1/studio/batches/{batch_id}/chat", { params: { path: { batch_id: batchId } } }),
      );
      setView({ director: p.director, messages: p.messages });
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [batchId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the chat is read when its batch is known
    void load();
  }, [load]);
  const loaded = view !== null;
  useEffect(() => {
    if (!batchId || !loaded) return;
    return followBatch(batchId, ["chat", "batch"], (e) =>
      setView((v) =>
        !v
          ? v
          : e.type === "chat"
            ? addMessage(v, e.data)
            : e.type === "batch"
              ? withDirector(v, e.data.director)
              : v,
      ),
    );
  }, [batchId, loaded]);
  const send = useCallback(
    async (text: string) => {
      if (!batchId) return false;
      try {
        const m = await ok(
          api.POST("/v1/studio/batches/{batch_id}/chat", {
            params: { path: { batch_id: batchId } },
            body: { text },
          }),
        );
        setView((v) => v && addMessage(v, m));
        setError("");
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      }
    },
    [batchId],
  );
  return { view, error, send, load };
}

/** The director's thread (plan 62 PD6): "Director · Batch 12", its state and wakes (3/100), ×; the messages as a
 * thread (a notice as a "—" line, tool calls folded under "2 tool calls ›", a message's right-click Copy), "No
 * messages" when empty, and the composer (⌘↵ sends). */
export function ChatPanel({
  batch,
  chat,
  onClose,
}: {
  batch: S<"Batch">;
  chat: ReturnType<typeof useChat>;
  onClose?: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const v = chat.view;
  const count = v?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" }); // an effect returns nothing (a returned promise would be called as cleanup)
  }, [count]);
  const closed = v ? chatClosed(batch, v.director) : "";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    if (await chat.send(t)) setText("");
    setSending(false);
  }
  const copy = (m: { text: string }) => ({
    title: "Message",
    items: [
      {
        id: "chat.copy",
        label: "Copy",
        icon: Copy,
        onPick: () => void navigator.clipboard?.writeText(m.text),
      },
    ],
  });
  return (
    <section aria-label="Chat with director" className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 flex-1 truncate text-title">Director · {batch.title}</h2>
        {v && (
          <span className={TONE[v.director.state]} title={directorState(v.director)}>
            {directorState(v.director).split(" · ")[0]}
          </span>
        )}
        {v && (
          <span className="mono text-micro text-t2" aria-label="Wakes">
            {v.director.wakes}/{v.director.max_wakes}
          </span>
        )}
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            className="grid size-8 place-items-center rounded-full text-t2 hover:bg-s3"
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      {chat.error && <ErrorNote onRetry={chat.load}>{chat.error}</ErrorNote>}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto" aria-live="polite">
        {v?.messages.length === 0 && <EmptyState>No messages</EmptyState>}
        {v?.messages.map((m) =>
          m.role === "notice" ? (
            <p key={m.id} className="m-0 self-center text-meta text-t2">
              — {m.text}
            </p>
          ) : (
            <div
              key={m.id}
              onContextMenu={(e) => openMenu(e, copy(m))}
              className={`max-w-[92%] rounded-[18px] px-3 py-2 text-ui leading-[19px] break-words whitespace-pre-wrap ${
                m.role === "user"
                  ? "self-end rounded-br-md bg-s4"
                  : "self-start rounded-bl-md bg-s2"
              }`}
            >
              {m.text}
              {m.tool_calls.length > 0 && (
                <details className="mt-1.5 text-meta text-t2">
                  <summary className="cursor-pointer list-none">
                    {m.tool_calls.length} tool call{m.tool_calls.length === 1 ? "" : "s"} ›
                  </summary>
                  {m.tool_calls.map((c) => (
                    <div key={c.id} className="mono pt-0.5 pl-3 text-micro">
                      {callLine(c)}
                    </div>
                  ))}
                </details>
              )}
            </div>
          ),
        )}
        <div ref={end} />
      </div>
      <form className="flex items-end gap-2" onSubmit={(e) => void submit(e)}>
        <TextArea
          id="chat-in"
          aria-label="Message the director"
          expand="Message"
          className="in h-auto flex-1 py-2"
          rows={2}
          maxLength={2000}
          disabled={!!closed || !v}
          placeholder={closed || "Message"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
              (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }}
        />
        <button
          type="submit"
          className="key h-key px-[18px]"
          disabled={!!closed || !v || sending || !text.trim()}
        >
          Send{" "}
          <kbd className="ml-1 font-mono text-micro opacity-70">
            <Mod k="↵" />
          </kbd>
        </button>
      </form>
    </section>
  );
}
