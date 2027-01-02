import type { PadTodo } from "@opsbot-desk/server/api";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { api } from "@/lib/api.ts";
import { FRONT, byDay, dayPath, nearWords, padPath, shortDay, todayIn } from "@/lib/days.ts";
import { useDesk, useDeskState, useNow } from "@/lib/desk-context.ts";
import { withoutMarks } from "@/lib/outline.ts";
import { checkOff } from "@/lib/pads.ts";
import { useKeptPlace } from "@/lib/place.ts";
import { Icon } from "./Icon.tsx";
import { MarkTags } from "./PadEditor.tsx";
import { Screen } from "./Screen.tsx";

/** The open todos of all pads, asked for again when one is saved. */
function useTodos() {
  const desk = useDesk();
  const [todos, setTodos] = useState<PadTodo[] | null>(null);
  const [isFailed, setIsFailed] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    let asked = 0;
    const load = () => {
      asked += 1;
      const mine = asked;
      api.padTodos().then(
        (found) => {
          if (isCurrent && mine === asked) {
            setTodos(found.todos);
            setIsFailed(false);
          }
        },
        () => isCurrent && setIsFailed(true),
      );
    };
    load();
    const stop = desk.followPads(({ type }) => type !== "pad.lock" && load());
    return () => {
      isCurrent = false;
      stop();
    };
  }, [desk]);
  return { todos, isFailed };
}

const idOf = ({ key, line }: PadTodo) => `${key}/${line}`;

export function TodoRow({
  todo,
  today,
  onDone,
}: {
  todo: PadTodo;
  today: string;
  onDone: (text: string) => void;
}) {
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { text, marks } = withoutMarks(todo.text);
  const path = padPath(todo, today, todo.line);
  const done = async () => {
    setIsSending(true);
    setProblem(null);
    const wrong = await checkOff(todo);
    setProblem(wrong);
    // One that is done is no longer in the list, as soon as the list has come again.
    if (wrong) {
      setIsSending(false);
    } else {
      onDone(text);
    }
  };
  const words = (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {text}
      {todo.title && <span className="text-hint text-muted block">{todo.title}</span>}
    </span>
  );
  return (
    <li className="border-line border-b">
      <div className="flex items-center gap-1">
        <button
          type="button"
          role="checkbox"
          aria-checked={isSending}
          aria-label={`Done: ${text}`}
          disabled={isSending}
          className="icon-button -ml-3"
          onClick={() => void done()}
        >
          <span className="border-control bg-card grid size-[1.1rem] place-items-center rounded-[0.25rem] border-[1.5px]">
            {isSending && <Icon name="check" size={13} />}
          </span>
        </button>
        {path ? (
          <Link
            to={path}
            state={{ returns: true }}
            data-row={idOf(todo)}
            className="row mr-0 ml-0 min-h-11 flex-1 content-center px-2"
          >
            {words}
          </Link>
        ) : (
          <span className="grid min-h-11 flex-1 content-center px-2 py-2">{words}</span>
        )}
        <MarkTags marks={marks} isReachable />
      </div>
      {problem && (
        <p role="alert" className="text-hint flex items-center gap-2 pb-2">
          <Icon name="alert" size={18} />
          {problem}
        </p>
      )}
    </li>
  );
}

function Todos({ zone }: { zone: string }) {
  const now = useNow();
  const navigate = useNavigate();
  const today = todayIn(zone, now);
  const { todos, isFailed } = useTodos();
  const [done, setDone] = useState<string | null>(null);
  const { scroller, heading, onScroll, onClick } = useKeptPlace(todos !== null, todos?.length ?? 0);
  return (
    <Screen now={now} scroller={scroller} onScroll={onScroll}>
      <Link
        to={FRONT}
        className="min-h-tap text-hint -mt-2 -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            void navigate(FRONT);
          }
        }}
      >
        <Icon name="back" />
        Today
      </Link>
      <h1 ref={heading} tabIndex={-1} className="text-lead font-extrabold outline-none">
        Open todos
      </h1>
      <p role="status" className="text-hint text-muted pt-1 pb-2">
        {isFailed
          ? "The todos did not load. They are asked for again when something changes."
          : todos === null
            ? "Loading"
            : done !== null
              ? `“${done}” is done.`
              : todos.length === 0
                ? "No todo is open."
                : ""}
      </p>
      {/* The rows are links. What is heard here is where the list was left. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div onClick={onClick}>
        {byDay(todos ?? []).map(({ day, todos: some }) => (
          <section key={day} aria-label={shortDay(day, today)} className="pt-3">
            <h2 className="section-label">
              <Link to={dayPath(day, today)} className="hover:text-ink">
                {nearWords(day, today) ?? shortDay(day, today)}
              </Link>
            </h2>
            <ul>
              {some.map((todo) => (
                <TodoRow
                  // A line that moved is another one, and its text says so.
                  key={`${idOf(todo)} ${todo.text}`}
                  todo={todo}
                  today={today}
                  onDone={setDone}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Screen>
  );
}

/** What is still to do in all pads, the newest day first. */
export function TodoList() {
  const { me } = useDeskState();
  const now = useNow();
  if (!me) {
    return (
      <Screen now={now}>
        <p role="status" className="text-muted">
          Loading
        </p>
      </Screen>
    );
  }
  return me.pads.on ? <Todos zone={me.pads.time_zone} /> : <Navigate to={FRONT} replace />;
}
