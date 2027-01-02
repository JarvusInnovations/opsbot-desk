import type { FastifyError, FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import type { Message, RecordDone } from "./api.ts";
import { Approvals } from "./approvals.ts";
import { registerGateway, thePerson } from "./auth.ts";
import { CalendarFollower } from "./calendar/follow.ts";
import { Checks } from "./checks.ts";
import type { Config } from "./config.ts";
import { BlobStore, FileRefused } from "./files.ts";
import { registerLive } from "./live.ts";
import { MergeRefused, Merges, mayMergeIn } from "./merges.ts";
import { OwedWakes } from "./owed-wakes.ts";
import { BotRecords } from "./records/bot-records.ts";
import { PadRefused, Pads } from "./pads.ts";
import { Push } from "./push.ts";
import { NOT_PAIRED, PAIRED } from "./plain.ts";
import { BranchFollower } from "./references/branches.ts";
import { ReferenceFollower } from "./references/follow.ts";
import { askRoutes } from "./routes/asks.ts";
import { approvalRoutes } from "./routes/approvals.ts";
import { appRoutes } from "./routes/app.ts";
import { botRoutes } from "./routes/bot.ts";
import { calendarRoutes } from "./routes/calendar.ts";
import { clientRoutes } from "./routes/client.ts";
import { decisionRoutes } from "./routes/decisions.ts";
import { doneRoutes } from "./routes/done.ts";
import { doneTodayRoutes } from "./routes/done-today.ts";
import { fileRoutes } from "./routes/files.ts";
import { owedRoutes } from "./routes/owed.ts";
import { padRoutes } from "./routes/pads.ts";
import { pageRoutes } from "./routes/pages.ts";
import { referenceRoutes } from "./routes/references.ts";
import { recordRoutes } from "./routes/records.ts";
import { stepRoutes } from "./routes/steps.ts";
import { threadRoutes } from "./routes/threads.ts";
import { workRoutes } from "./routes/work.ts";
import { Probes } from "./separation.ts";
import { viewRoutes } from "./routes/views.ts";
import { StoreError } from "./store/errors.ts";
import type { Clock, Store } from "./store/store.ts";
import { type MessageWakeLine, type WakeLine, appendWakeLine } from "./wake.ts";
import { WorkDesk } from "./work.ts";

declare module "fastify" {
  interface FastifyInstance {
    config: Config;
    store: Store;
    blobs: BlobStore;
    checks: Checks;
    push: Push;
    approvals: Approvals;
    work: WorkDesk;
    references: ReferenceFollower;
    branches: BranchFollower;
    merges: Merges;
    pads: Pads;
    /** The bot's repository, in the server's own clone. */
    records: BotRecords;
    calendar: CalendarFollower;
    owedWakes: OwedWakes;
    /** Tells the bot's loop the person wrote or answered. Never holds up or fails that itself. */
    wakeLoop: (message: Woken) => void;
    /** The same, for a record the person marked as done. */
    wakeForRecord: (done: RecordDone, isNote?: boolean) => void;
    /** Tells the person's devices about an answer that landed. A step never is one. */
    announce: (message: Message) => void;
  }
}

/** What the loop is woken for: a message, or an answer on a card of one, or a nudge. */
type Woken = Pick<Message, "created_at" | "thread" | "id"> &
  Pick<MessageWakeLine, "approval" | "ask" | "decisions" | "step" | "owed" | "done">;

export interface AppOptions {
  config: Config;
  store: Store;
  botToken: () => string;
  push?: Push;
  now?: Clock;
  githubApi?: string | undefined;
  google?: { api: string; token: string } | undefined;
}

const STATUS: Record<StoreError["code"], number> = {
  not_found: 404,
  invalid: 400,
  answers_required: 409,
  stopped: 409,
  replaced: 409,
  already_replaced: 409,
  not_stopped: 409,
  approvals_off: 409,
  already_answered: 409,
  ended: 409,
  withdrawn: 409,
  already_reported: 409,
  changed: 409,
  not_approved: 409,
  spent: 409,
  record_changed: 409,
  not_done: 409,
  already_checked: 409,
  looks_secret: 400,
  held_by_person: 409,
  already_settled: 409,
  other_thread: 409,
  too_soon: 429,
  record_has_card: 409,
  record_has_thread: 409,
  record_closed: 409,
  still_open: 409,
  already_open: 409,
  new_messages: 409,
  too_many_chats: 429,
  not_written: 409,
};
const FILE_STATUS: Record<FileRefused["code"], number> = {
  too_large: 413,
  type_refused: 415,
  empty: 400,
  storage_full: 507,
  page_refused: 400,
};

const PAD_STATUS: Record<PadRefused["code"], number> = {
  pads_off: 409,
  event_unknown: 404,
  stale_version: 409,
  event_required: 400,
  locked: 423,
  lock_lost: 423,
};

const PAGE_POLICY = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const desk: FastifyPluginAsync<AppOptions> = async (app, options) => {
  const { config, store, botToken, push } = options;
  app.decorate("config", config);
  app.decorate("store", store);
  const blobs = new BlobStore(config.dataDir);
  try {
    const stray = blobs.sweep(store.blobs().map(({ blob }) => blob));
    if (stray) app.log.info({ stray }, "removed files no attachment or page names");
  } catch (error) {
    // A damaged store still starts, so the person can read what is left and see what is wrong.
    app.log.error(error, "files no attachment or page names were not looked for");
  }
  app.decorate("blobs", blobs);
  app.decorate("checks", new Checks(store));
  const person = thePerson(config.auth);
  app.decorate(
    "push",
    push ?? new Push({ store, person, log: app.log, contact: config.pushContact }),
  );
  let waking = Promise.resolve();
  app.decorate("announce", (message: Message) => {
    if (message.landed === null) return;
    const { title, icon } = store.thread(message.thread, "");
    const words = message.cards
      .map((card) =>
        card.kind === "ask"
          ? card.ask.text
          : card.kind === "decisions"
            ? `To confirm: ${card.decisions.title}`
            : card.kind === "step"
              ? `Your step: ${card.step.title}`
              : card.kind === "done"
                ? `All done: ${card.done.summary}`
                : card.kind === "approval" && `Needs your approval: ${card.request.why}`,
      )
      .find(Boolean);
    void app.push.notify({
      title: icon ? `${icon} ${title}` : title,
      body: store.inWords(message.text || words || "") || `${config.botName} sent something.`,
      path: `/chat/${message.thread}`,
      tag: message.thread,
      thread: message.thread,
      message: message.id,
      landed: message.landed,
    });
  });
  const probes = new Probes();
  app.decorate(
    "approvals",
    new Approvals({ config, store, log: app.log, probes, now: options.now }),
  );
  app.decorate(
    "work",
    new WorkDesk({
      store,
      now: options.now,
      onError: (error) => app.log.error(error, "silent work was not ended"),
    }),
  );
  app.decorate(
    "references",
    new ReferenceFollower({
      store,
      tokens: config.github.tokens,
      api: options.githubApi,
      log: app.log,
      now: options.now,
      mayMerge: mayMergeIn(config),
    }),
  );
  app.decorate(
    "branches",
    new BranchFollower({
      store,
      references: app.references,
      now: options.now,
      onError: (error) => app.log.error(error, "the branches of workers were not looked at"),
    }),
  );
  app.decorate(
    "merges",
    new Merges({
      config,
      store,
      references: app.references,
      approvals: app.approvals,
      api: options.githubApi,
      log: app.log,
      now: options.now,
    }),
  );
  const records = new BotRecords({ config, store, log: app.log, now: options.now });
  app.decorate("records", records);
  const pads = new Pads({ config, store, log: app.log, records, now: options.now });
  app.decorate("pads", pads);
  app.decorate(
    "calendar",
    new CalendarFollower({
      config,
      store,
      google: options.google,
      log: app.log,
      now: options.now,
      onRead: (events) => void pads.follow(events),
    }),
  );
  const wake = (line: WakeLine) => {
    const { wakeFile } = config;
    if (!wakeFile) return;
    // One after another, so the last line in the file is the latest message.
    waking = waking
      .then(() => appendWakeLine(wakeFile, line, config.tokenFile !== null))
      .catch((error: unknown) => app.log.error(error, "the wake file was not written"));
  };
  app.decorate("wakeForRecord", ({ at, record, number }: RecordDone, isNote = false) =>
    wake({ at, record: { ...record, number, ...(isNote && { note: true }) } }),
  );
  app.decorate("wakeLoop", (message: Woken) => {
    const { created_at: at, thread, id, approval, ask, decisions, step, owed, done } = message;
    wake({
      at,
      thread,
      message: id,
      ...(approval && { approval }),
      ...(ask && { ask }),
      ...(decisions && { decisions }),
      ...(step && { step }),
      ...(owed && { owed }),
      ...(done && { done }),
    });
  });

  app.decorate(
    "owedWakes",
    new OwedWakes({
      store,
      tell: ({ id, thread, message, woke_at: at, wakes: wake }) =>
        app.wakeLoop({ created_at: at, thread, id: message, owed: { id, wake } }),
      onError: (error) => app.log.error(error, "what the bot owes was not woken"),
    }),
  );

  app.addHook("preClose", async () => app.owedWakes.close());
  app.addHook("preClose", async () => app.push.close());
  app.addHook("preClose", () => app.approvals.close());
  app.addHook("preClose", async () => app.work.close());
  // Before the reader of GitHub, which a merge under way still asks.
  app.addHook("preClose", () => app.merges.close());
  app.addHook("preClose", () => app.branches.stop());
  app.addHook("preClose", () => app.references.close());
  app.addHook("preClose", () => app.branches.close());
  // It takes as long as the repository does, and nobody waits for it.
  app.addHook("onReady", async () => app.pads.start());
  app.addHook("preClose", () => app.pads.close());
  app.addHook("preClose", () => app.records.close());
  app.addHook("preClose", () => app.calendar.close());
  // A message taken just before the end still leaves its line.
  app.addHook("onClose", () => waking);

  registerGateway(app, { mode: config.auth, botToken, probes });

  app.addHook("onSend", async (_request, reply) => {
    if (!reply.hasHeader("content-security-policy")) {
      reply.header("content-security-policy", PAGE_POLICY);
    }
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
  });
  // The route's pattern, never its address: ids and search words stay out of the log.
  app.addHook("onResponse", async (request, reply) => {
    request.log.info({
      method: request.method,
      route: request.routeOptions.url ?? "none",
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof StoreError) {
      const { code, message, newest, held } = error;
      return reply.code(STATUS[code]).send({
        error: code,
        message,
        ...(newest ? { newest } : {}),
        ...(held ? { held } : {}),
      });
    }
    if (error instanceof MergeRefused) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    if (error instanceof PadRefused) {
      const { code, message, more } = error;
      return reply.code(PAD_STATUS[code]).send({ error: code, message, ...more });
    }
    if (error instanceof FileRefused) {
      return reply
        .code(FILE_STATUS[error.code])
        .send({ error: error.code, message: error.message });
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      const message = error.message
        .replace(
          'must match format "plain-line"',
          "must be one line, with single spaces and no characters that cannot be seen",
        )
        // The pattern itself has quotes and backticks in it, and helps nobody.
        .replace(`must match pattern "${PAIRED}"`, NOT_PAIRED)
        .replace(/(_label) must match pattern .*$/, "$1 must be one or two words")
        .replace('must match format "https-address"', "must be an https address")
        .replace('must match format "day"', "must be a day such as 2026-01-09")
        .replace(
          'must match format "day-or-time"',
          "must be a day such as 2026-01-09, or a time with its zone",
        )
        .replace(
          'must match format "plain-text"',
          "must be words, with no characters that cannot be seen or that change their order",
        );
      return reply.code(status).send({ error: "invalid", message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "failed", message: "The Desk could not do that." });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: "not_found", message: "There is nothing here." }),
  );

  registerLive(app, store);
  await app.register(appRoutes, { prefix: "/api" });
  await app.register(threadRoutes, { prefix: "/api" });
  await app.register(fileRoutes, { prefix: "/api" });
  await app.register(pageRoutes, { prefix: "/api" });
  await app.register(botRoutes, { prefix: "/api" });
  await app.register(approvalRoutes, { prefix: "/api" });
  await app.register(askRoutes, { prefix: "/api" });
  await app.register(decisionRoutes, { prefix: "/api" });
  await app.register(stepRoutes, { prefix: "/api" });
  await app.register(referenceRoutes, { prefix: "/api" });
  await app.register(owedRoutes, { prefix: "/api" });
  await app.register(doneRoutes, { prefix: "/api" });
  await app.register(doneTodayRoutes, { prefix: "/api" });
  await app.register(recordRoutes, { prefix: "/api" });
  await app.register(padRoutes, { prefix: "/api" });
  await app.register(workRoutes, { prefix: "/api" });
  await app.register(calendarRoutes, { prefix: "/api" });
  await app.register(viewRoutes);
  await app.register(clientRoutes);
  await records.start(pads);
};

export default fp(desk, { fastify: "5.x", name: "desk" });
