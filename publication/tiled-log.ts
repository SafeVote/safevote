// Local operator for the C2SP static tree. SQLite reserves each append before a
// signer sees its checkpoint. Lean constructs every path, tile, root and proof.
import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createOnce, readOptional, replace, syncDirectory } from "./files.ts";
import { errorCode } from "./target.ts";

const executable = fileURLToPath(new URL("../.lake/build/bin/safevote-tiled-log", import.meta.url));
let initialRoot: string | undefined;

export interface TiledLogOptions {
  readonly directory: string;
  /** Existing private parent outside the published directory. */
  readonly journal: string;
  readonly origin: string;
  /** Authenticate the requested checkpoint with the configured log signing
   * policy. The Format 2 coordinator verifies the signatures before returning. */
  readonly signCheckpoint: (
    checkpoint: Buffer,
    proofFrom: (oldSize: number) => Buffer[],
  ) => Promise<Buffer>;
}

export interface TiledHead {
  readonly size: number;
  readonly root: string;
  readonly note: Buffer;
}

function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("log.size");
  return value;
}
function hex(value: unknown, size?: number): string {
  if (
    typeof value !== "string" ||
    !/^(?:[0-9a-f]{2})+$/.test(value) ||
    (size !== undefined && value.length !== size * 2)
  )
    throw Error("log.invalid-reply");
  return value;
}
function run(args: string[], input?: Uint8Array): unknown {
  return JSON.parse(
    execFileSync(executable, args, {
      input,
      stdio: ["pipe", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 1 << 20,
    }),
  );
}
// The publisher and the consistency verifier use the same Lean tree definition.
function emptyRoot(): string {
  return (initialRoot ??= hex(run(["empty-root"]), 32));
}
function head(row: Record<string, unknown> | undefined): TiledHead {
  if (!row) return { size: 0, root: emptyRoot(), note: Buffer.alloc(0) };
  if (!(row["note"] instanceof Uint8Array)) throw Error("log.journal");
  return { size: integer(row["size"]), root: hex(row["root"], 32), note: Buffer.from(row["note"]) };
}

async function install(directory: string, stage: string, path: string) {
  const bytes = await readFile(join(stage, path));
  const target = join(directory, path);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  try {
    await createOnce(target, bytes);
  } catch (err) {
    if (errorCode(err) !== "EEXIST") throw err;
    if (!(await readFile(target)).equals(bytes)) throw Error("log.conflict", { cause: err });
    await syncDirectory(parent);
  }
  // A newly created ancestor must survive a crash along with the file.
  for (let dir = parent; dir !== directory; dir = dirname(dir)) await syncDirectory(dirname(dir));
}

export async function openTiledLog(options: TiledLogOptions): Promise<{
  head(): TiledHead;
  append(expectedSize: number, entry: Uint8Array): Promise<TiledHead>;
  resume(): Promise<TiledHead>;
  proofFrom(oldSize: number): Buffer[];
  close(): void;
}> {
  await mkdir(options.directory, { recursive: true });
  const directory = await realpath(options.directory);
  const journal = join(
    await realpath(dirname(resolve(options.journal))),
    basename(options.journal),
  );
  if (journal === directory || journal.startsWith(directory + "/"))
    throw Error("log.private-journal");
  const handle = await open(
    journal,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const metadata = await handle.stat();
    if (!metadata.isFile() || metadata.nlink !== 1 || metadata.mode & 0o077)
      throw Error("log.private-journal");
  } finally {
    await handle.close();
  }
  const db = new DatabaseSync(journal);
  const checkpoint = join(directory, "checkpoint");
  const latest = () =>
    head(
      db
        .prepare(
          "SELECT size, root, note FROM entries WHERE published=1 ORDER BY size DESC LIMIT 1",
        )
        .get(),
    );
  try {
    db.exec("PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
    const app = db.prepare("PRAGMA application_id").get()?.["application_id"];
    const version = db.prepare("PRAGMA user_version").get()?.["user_version"];
    const application = 0x53565450; // SVTP
    if (app === 0 && version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
      db.exec(`PRAGMA application_id=${application}; PRAGMA user_version=1;
      CREATE TABLE config (id INTEGER PRIMARY KEY CHECK (id=1), origin TEXT NOT NULL, directory TEXT NOT NULL);
      CREATE TABLE entries (
        size INTEGER PRIMARY KEY CHECK(size>0), entry BLOB NOT NULL, root TEXT, note BLOB,
        published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)),
        CHECK ((root IS NULL) = (note IS NULL)), CHECK(published=0 OR note IS NOT NULL));`);
    } else if (app !== application || version !== 1) throw Error("log.journal");
    db.prepare("INSERT OR IGNORE INTO config VALUES (1,?,?)").run(options.origin, directory);
    const config = db.prepare("SELECT * FROM config WHERE id=1").get();
    if (config?.["origin"] !== options.origin || config["directory"] !== directory)
      throw Error("log.scope");
    db.exec("COMMIT");
  } catch (err) {
    db.close();
    throw err;
  }

  async function locked<T>(operation: () => Promise<T>): Promise<T> {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await operation();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  async function publish() {
    return locked(async () => {
      const prior = latest();
      const row = db
        .prepare("SELECT * FROM entries WHERE size=? AND note IS NOT NULL")
        .get(prior.size + 1);
      const visible = await readOptional(checkpoint);
      if (row && visible?.equals(head(row).note)) {
        // The atomic rename survived a crash before SQLite marked it published.
        await syncDirectory(directory);
      } else {
        if (prior.size === 0 ? visible !== undefined : !visible?.equals(prior.note))
          throw Error("log.conflict");
        if (!row) return prior;
        await replace(checkpoint, head(row).note);
      }
      db.prepare("UPDATE entries SET published=1 WHERE size=?").run(prior.size + 1);
      return head(row);
    });
  }
  function prove(oldSize: number, current: Pick<TiledHead, "root" | "size">) {
    integer(oldSize);
    if (oldSize > current.size) throw Error("log.consistency");
    const previous =
      oldSize === current.size
        ? current.root
        : oldSize === 0
          ? emptyRoot()
          : hex(
              db.prepare("SELECT root FROM entries WHERE size=? AND published=1").get(oldSize)?.[
                "root"
              ],
              32,
            );
    const path = run([
      "proof",
      directory,
      String(oldSize),
      String(current.size),
      previous,
      current.root,
    ]);
    if (!Array.isArray(path)) throw Error("log.invalid-reply");
    return path.map((sibling) => Buffer.from(hex(sibling, 32), "hex"));
  }

  async function resume() {
    await publish();
    await locked(async () => {
      const prior = latest();
      const row = db
        .prepare("SELECT entry FROM entries WHERE size=? AND note IS NULL")
        .get(prior.size + 1);
      if (!row) return;
      if (!(row["entry"] instanceof Uint8Array)) throw Error("log.journal");
      const stage = await mkdtemp(join(dirname(journal), ".safevote-tiles-"));
      try {
        const reply = run(
          ["append", directory, stage, String(prior.size), prior.root, options.origin],
          row["entry"],
        );
        if (
          !reply ||
          typeof reply !== "object" ||
          !("paths" in reply) ||
          !Array.isArray(reply.paths) ||
          !("root" in reply) ||
          !("text" in reply)
        )
          throw Error("log.invalid-reply");
        const root = hex(reply.root, 32),
          text = hex(reply.text);
        for (const path of reply.paths) {
          if (
            typeof path !== "string" ||
            !/^tile\/(?:entries|[0-7])\/(?:x\d{3}\/)*\d{3}(?:\.p\/\d+)?$/.test(path)
          )
            throw Error("log.invalid-reply");
          await install(directory, stage, path);
        }
        const note = await options.signCheckpoint(Buffer.from(text, "hex"), (oldSize) =>
          prove(oldSize, { size: prior.size + 1, root }),
        );
        if (run(["check-note", text], note) !== true) throw Error("log.checkpoint");
        db.prepare("UPDATE entries SET root=?,note=? WHERE size=?").run(root, note, prior.size + 1);
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    });
    return publish();
  }

  return {
    head: latest,
    async append(expectedSize, raw) {
      integer(expectedSize);
      if (raw.length > 65535 || expectedSize === Number.MAX_SAFE_INTEGER)
        throw Error("limits.exceeded");
      const entry = Buffer.from(raw);
      // Reserve before external effects. A failed or interrupted signer can only
      // be retried with the very same entry under this sequence number.
      await publish();
      await locked(async () => {
        if (expectedSize > latest().size) throw Error("log.consistency");
        db.prepare("INSERT OR IGNORE INTO entries(size,entry) VALUES (?,?)").run(
          expectedSize + 1,
          entry,
        );
        const row = db.prepare("SELECT entry FROM entries WHERE size=?").get(expectedSize + 1);
        if (!(row?.["entry"] instanceof Uint8Array) || !entry.equals(row["entry"]))
          throw Error("log.conflict");
      });
      await resume();
      return head(
        db.prepare("SELECT * FROM entries WHERE size=? AND published=1").get(expectedSize + 1),
      );
    },
    resume,
    proofFrom: (oldSize) => prove(oldSize, latest()),
    close: () => db.close(),
  };
}
