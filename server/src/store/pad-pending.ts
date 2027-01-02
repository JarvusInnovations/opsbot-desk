import type { BotLine } from "../api.ts";
import type { Lent } from "./references.ts";

/* Lines the bot added to a pad while a device edited it. They wait here, also through a restart. */

export interface PendingLine extends BotLine {
  seq: number;
}

export class PadPendingRows {
  readonly #lent: Pick<Lent, "db" | "at" | "write">;

  constructor(lent: Pick<Lent, "db" | "at" | "write">) {
    this.#lent = lent;
  }

  keep(pad: string, lines: BotLine[]): void {
    const { db, at, write } = this.#lent;
    write(() => {
      for (const { text, todo } of lines) {
        db.query(
          "INSERT INTO pad_pending (pad, text, todo, at) VALUES ($pad, $text, $todo, $at)",
        ).run({ pad, text, todo: todo ? 1 : 0, at: at() });
      }
    });
  }

  of(pad: string): PendingLine[] {
    const rows = this.#lent.db
      .query("SELECT seq, text, todo FROM pad_pending WHERE pad = $pad ORDER BY seq")
      .all({ pad }) as { seq: number; text: string; todo: number }[];
    return rows.map((row) => ({ ...row, todo: row.todo === 1 }));
  }

  /** The pads with any. */
  pads(): string[] {
    const rows = this.#lent.db.query("SELECT DISTINCT pad FROM pad_pending").all() as {
      pad: string;
    }[];
    return rows.map(({ pad }) => pad);
  }

  /** They are in the pad. */
  added(lines: PendingLine[]): void {
    for (const { seq } of lines) {
      this.#lent.db.query("DELETE FROM pad_pending WHERE seq = $seq").run({ seq });
    }
  }
}
