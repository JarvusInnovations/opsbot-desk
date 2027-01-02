import { LIMITS } from "../api.ts";
import { PAIRED } from "../plain.ts";
import { MOST_IN_THE_WAY } from "../references/in-the-way.ts";

/** An address a browser can open. Read the way a browser reads it, since a pattern lets bad ones by. */
export const isWebAddress = (value: string): boolean =>
  /^https?:\/\/\S+$/i.test(value) && URL.canParse(value);

export const isSecureAddress = (value: string): boolean =>
  isWebAddress(value) && /^https:/i.test(value);

/** JSON Schemas the routes share. Every body refuses a field it does not know. */

export const id = { type: "string", pattern: "^[0-9a-f]{20}$" } as const;

/** Made by the page for one message, so sending it again cannot say it twice. */
export const sendKey = { type: "string", pattern: "^[A-Za-z0-9-]{16,64}$" } as const;

export const threadParams = {
  type: "object",
  required: ["thread"],
  properties: { thread: id },
} as const;

export const messageParams = {
  type: "object",
  required: ["thread", "message"],
  properties: { thread: id, message: id },
} as const;

/** A record of the bot's: a sheet, and an id that can stand in a key and a command. */
export const recordName = {
  sheet: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,63}$" },
  id: { type: "string", pattern: `^[A-Za-z0-9][A-Za-z0-9._/@+=-]{0,${LIMITS.recordId - 1}}$` },
} as const;

/** What a chat of the bot's is about, by a key of its own. */
export const topic = { type: "string", pattern: "^[a-z0-9][a-z0-9._:/-]{0,99}$" } as const;

/** What a thread is called. The store says what is wrong with one, in words for a person. */
export const naming = {
  title: { type: "string", maxLength: 1000 },
  /** Null: no icon. */
  icon: { type: ["string", "null"], maxLength: 200 },
} as const;

/** What the bot starts a chat with, beside its first message. */
export const botThread = {
  title: naming.title,
  icon: { type: "string", maxLength: 200 },
  topic,
  from: {
    type: "object",
    additionalProperties: false,
    required: ["thread"],
    properties: { thread: id, message: id },
  },
} as const;

export const files = {
  type: "array",
  maxItems: LIMITS.files,
  uniqueItems: true,
  items: id,
} as const;

const line = { type: "string", minLength: 1, maxLength: 300, pattern: PAIRED } as const;
const url = { type: "string", maxLength: 2000, format: "web-address" } as const;

/** Words with something in them to read. */
export const words = (maxLength: number) =>
  ({ type: "string", minLength: 1, maxLength, pattern: "\\S" }) as const;

/** What stands on a card where nothing may be hidden, in one line or in several. */
export const shownLine = (maxLength: number) =>
  ({ type: "string", minLength: 1, maxLength, format: "plain-line" }) as const;
export const shownText = (maxLength: number) =>
  ({ type: "string", minLength: 1, maxLength, format: "plain-text" }) as const;

/** The same where the page shows code: each backtick has to have its pair. For what the bot writes. */
export const writtenLine = (maxLength: number) =>
  ({ ...shownLine(maxLength), pattern: PAIRED }) as const;
export const writtenText = (maxLength: number) =>
  ({ ...shownText(maxLength), pattern: PAIRED }) as const;
export const writtenWords = (maxLength: number) =>
  ({ ...words(maxLength), allOf: [{ pattern: PAIRED }] }) as const;

/** What an item of decisions is called while it is kept: one word, or two. */
const keepLabel = { ...shownLine(LIMITS.keepLabel), pattern: "^\\S+(?: \\S+)?$" } as const;

/** When something the bot owes is to wake. What is wrong with one is said where it is read. */
export const wakesAt = { type: "string", minLength: 1, maxLength: 40 } as const;

/** What the bot says it will do, on its card. */
export const owedCard = {
  what: writtenLine(LIMITS.owed),
  waits_on: writtenLine(LIMITS.owed),
  ref: shownLine(LIMITS.workRef),
  wakes_at: wakesAt,
} as const;

export const cards = {
  type: "array",
  maxItems: LIMITS.cards,
  items: {
    type: "object",
    required: ["kind"],
    discriminator: { propertyName: "kind" },
    oneOf: [
      {
        additionalProperties: false,
        required: ["title", "url"],
        properties: { kind: { const: "link" }, title: line, url, line },
      },
      {
        additionalProperties: false,
        required: ["title", "url"],
        properties: {
          kind: { const: "pr" },
          title: line,
          url,
          number: { type: "integer", minimum: 1 },
          line,
        },
      },
      {
        additionalProperties: false,
        required: ["text", "options"],
        properties: {
          kind: { const: "question" },
          text: { ...line, maxLength: 1000 },
          options: {
            type: "array",
            minItems: 2,
            maxItems: 9,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["label"],
              properties: { label: line, detail: line },
            },
          },
          recommended: { type: "integer", minimum: 0, maximum: 8 },
        },
      },
      {
        additionalProperties: false,
        required: ["text", "why"],
        properties: {
          kind: { const: "ask" },
          text: writtenWords(LIMITS.ask),
          why: writtenWords(LIMITS.ask),
          blocks: writtenWords(LIMITS.ask),
          if_silent: writtenWords(LIMITS.ask),
          options: {
            type: "array",
            maxItems: LIMITS.options,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["label"],
              properties: {
                label: writtenWords(LIMITS.option),
                leads: writtenWords(LIMITS.option),
              },
            },
          },
          recommended: { type: "integer", minimum: 1, maximum: LIMITS.options },
          multi: { type: "boolean" },
          allow_none: { type: "boolean" },
        },
      },
      {
        additionalProperties: false,
        required: ["title", "why", "items"],
        properties: {
          kind: { const: "decisions" },
          title: writtenLine(LIMITS.option),
          why: writtenText(LIMITS.ask),
          blocks: writtenText(LIMITS.ask),
          if_silent: writtenText(LIMITS.ask),
          keep_label: keepLabel,
          items: {
            type: "array",
            minItems: 2,
            maxItems: LIMITS.decisions,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["statement"],
              properties: {
                statement: writtenLine(LIMITS.statement),
                detail: writtenText(LIMITS.option),
                alternative: writtenLine(LIMITS.option),
              },
            },
          },
        },
      },
      {
        additionalProperties: false,
        required: ["title", "why"],
        dependencies: { returns_optional: ["returns"] },
        properties: {
          kind: { const: "step" },
          title: writtenLine(LIMITS.option),
          why: writtenText(LIMITS.ask),
          waits: writtenText(LIMITS.ask),
          how: { type: "array", maxItems: LIMITS.how, items: writtenLine(LIMITS.ask) },
          link: { type: "string", maxLength: 2000, format: "https-address" },
          copy: {
            type: "array",
            maxItems: LIMITS.copies,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["label", "text"],
              properties: { label: writtenLine(LIMITS.option), text: shownText(LIMITS.copy) },
            },
          },
          returns: writtenLine(LIMITS.option),
          returns_optional: { type: "boolean" },
          due: { type: "string", format: "day-or-time" },
          record: {
            type: "object",
            additionalProperties: false,
            required: ["sheet", "id"],
            properties: {
              ...recordName,
              title: shownLine(LIMITS.option),
              url: { type: "string", maxLength: 2000, format: "https-address" },
            },
          },
        },
      },
      {
        additionalProperties: false,
        required: ["what"],
        properties: { kind: { const: "owed" }, ...owedCard },
      },
      {
        additionalProperties: false,
        required: ["summary"],
        properties: {
          kind: { const: "done" },
          summary: writtenText(LIMITS.doneSummary),
          did: { type: "array", maxItems: LIMITS.did, items: writtenLine(LIMITS.doneLine) },
          left: { type: "array", maxItems: LIMITS.left, items: writtenLine(LIMITS.doneLine) },
        },
      },
    ],
  },
} as const;

export const botPost = {
  /** One message, or several of the same thread. */
  answers: {
    anyOf: [id, { type: "array", minItems: 1, maxItems: LIMITS.answers, items: id }],
  },
  step: { type: "string", minLength: 1, maxLength: LIMITS.step },
  text: { type: "string", maxLength: LIMITS.text },
  cards,
  /** What it delivers of what the bot owes in the thread. */
  settles: { type: "array", maxItems: LIMITS.cards, uniqueItems: true, items: id },
  files,
  page: id,
} as const;

/** What a card showed of a pull request: its latest commit, and the branch it goes into. */
const shownPull = {
  sha: { type: "string", pattern: "^[0-9a-f]{40,64}$" },
  base: { type: "string", minLength: 1, maxLength: 300 },
} as const;

export const lookBody = {
  type: "object",
  additionalProperties: false,
  required: ["sha", "base"],
  properties: { ...shownPull, again: { type: "boolean" } },
} as const;

export const mergeBody = {
  type: "object",
  additionalProperties: false,
  required: ["sha", "base"],
  properties: {
    ...shownPull,
    over: {
      type: "array",
      maxItems: MOST_IN_THE_WAY,
      items: { type: "string", maxLength: 200 },
    },
  },
} as const;
