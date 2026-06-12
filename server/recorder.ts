// Vite middleware that persists recording sessions: every payload is appended
// to a per-session NDJSON file first (durable, append-only), then inserted
// into MongoDB. Mongo failures land in a pending queue that is flushed when
// the connection returns, so the local file is always the source of truth.

import fs from "node:fs";
import path from "node:path";
import { MongoClient, type Db } from "mongodb";
import type { Plugin, Connect } from "vite";
import type { ServerResponse } from "node:http";

const DATA_DIR = path.resolve("data");
const SESSIONS_DIR = path.join(DATA_DIR, "sessions");
const PENDING_FILE = path.join(DATA_DIR, "pending.ndjson");
const FLUSH_INTERVAL_MS = 60_000;

// ---- Types ---- //

interface SessionStart {
  sessionId: string;
  startedAt: number;
  intervalMs: number;
  colorCount: number;
}

interface Sample {
  sessionId: string;
  ts: number;
  colors: { css: string; weight: number }[];
}

interface SessionStop {
  sessionId: string;
  endedAt: number;
}

type PendingOp =
  | { op: "session-start"; doc: SessionStart }
  | { op: "sample"; doc: Sample }
  | { op: "session-stop"; doc: SessionStop };

// ---- Mongo ---- //

let client: MongoClient | null = null;
let indexesEnsured = false;

async function getDb(uri: string): Promise<Db | null> {
  if (!uri) return null;
  try {
    if (!client) {
      client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    }
    await client.connect();
    const db = client.db("time-color");
    if (!indexesEnsured) {
      await db.collection("samples").createIndex({ sessionId: 1, ts: 1 });
      await db.collection("samples").createIndex({ ts: 1 });
      indexesEnsured = true;
    }
    return db;
  } catch (err) {
    console.error("[recorder] MongoDB unreachable:", (err as Error).message);
    return null;
  }
}

async function applyOp(db: Db, pending: PendingOp) {
  if (pending.op === "session-start") {
    const { sessionId, ...rest } = pending.doc;
    await db
      .collection("sessions")
      .updateOne(
        { _id: sessionId as any },
        { $set: { ...rest, endedAt: null } },
        { upsert: true },
      );
  } else if (pending.op === "sample") {
    await db.collection("samples").insertOne({ ...pending.doc });
  } else {
    await db
      .collection("sessions")
      .updateOne(
        { _id: pending.doc.sessionId as any },
        { $set: { endedAt: pending.doc.endedAt } },
      );
  }
}

// ---- Pending queue ---- //

function queuePending(op: PendingOp) {
  fs.appendFileSync(PENDING_FILE, JSON.stringify(op) + "\n");
}

let flushing = false;

async function flushPending(uri: string) {
  if (flushing || !fs.existsSync(PENDING_FILE)) return;
  flushing = true;
  try {
    const lines = fs
      .readFileSync(PENDING_FILE, "utf8")
      .split("\n")
      .filter(Boolean);
    if (lines.length === 0) return;

    const db = await getDb(uri);
    if (!db) return;

    let done = 0;
    for (const line of lines) {
      try {
        await applyOp(db, JSON.parse(line) as PendingOp);
        done++;
      } catch {
        break; // Mongo dropped again; keep the rest queued.
      }
    }
    if (done > 0) {
      const remaining = lines.slice(done);
      const tmp = PENDING_FILE + ".tmp";
      fs.writeFileSync(tmp, remaining.map((l) => l + "\n").join(""));
      fs.renameSync(tmp, PENDING_FILE);
      console.log(`[recorder] flushed ${done} pending op(s) to MongoDB`);
    }
  } finally {
    flushing = false;
  }
}

// ---- Session files ---- //

// Maps live sessionIds to their NDJSON file. After a dev-server restart the
// map is empty, so writes fall back to a recovery file named by sessionId.
const sessionFiles = new Map<string, string>();

function sessionFilePath(sessionId: string, startedAt: number): string {
  const d = new Date(startedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const file = path.join(SESSIONS_DIR, `session-${stamp}.ndjson`);
  sessionFiles.set(sessionId, file);
  return file;
}

function fileFor(sessionId: string): string {
  return (
    sessionFiles.get(sessionId) ??
    path.join(SESSIONS_DIR, `session-recovered-${sessionId}.ndjson`)
  );
}

function appendLine(file: string, record: object) {
  fs.appendFileSync(file, JSON.stringify(record) + "\n");
}

// ---- HTTP helpers ---- //

function readBody(req: Connect.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: object) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

// ---- Plugin ---- //

export function recorderApi(mongoUri: string): Plugin {
  return {
    name: "time-color-recorder",

    configureServer(server) {
      fs.mkdirSync(SESSIONS_DIR, { recursive: true });
      if (!mongoUri) {
        console.warn(
          "[recorder] MONGODB_URI not set — samples will only be written locally and queued in data/pending.ndjson",
        );
      }

      const flushTimer = setInterval(() => flushPending(mongoUri), FLUSH_INTERVAL_MS);
      server.httpServer?.on("close", () => clearInterval(flushTimer));

      async function persist(op: PendingOp) {
        const db = await getDb(mongoUri);
        if (!db) {
          queuePending(op);
          return;
        }
        try {
          await applyOp(db, op);
          flushPending(mongoUri); // Mongo is up; drain anything queued earlier.
        } catch (err) {
          console.error("[recorder] Mongo write failed, queued:", (err as Error).message);
          queuePending(op);
        }
      }

      function route(
        url: string,
        handler: (body: any) => Promise<object>,
      ) {
        server.middlewares.use(url, async (req, res) => {
          if (req.method !== "POST") {
            return json(res as ServerResponse, 405, { error: "POST only" });
          }
          try {
            const body = await readBody(req);
            json(res as ServerResponse, 200, await handler(body));
          } catch (err) {
            console.error(`[recorder] ${url} failed:`, err);
            json(res as ServerResponse, 500, { error: String(err) });
          }
        });
      }

      // Read API for replay: list sessions, fetch a session's samples.
      server.middlewares.use("/api/sessions", async (req, res) => {
        if (req.method !== "GET") {
          return json(res as ServerResponse, 405, { error: "GET only" });
        }
        try {
          const db = await getDb(mongoUri);
          if (!db) {
            return json(res as ServerResponse, 503, { error: "database unreachable" });
          }
          const url = (req.url ?? "/").split("?")[0];
          const samplesMatch = url.match(/^\/([^/]+)\/samples$/);

          if (url === "/" || url === "") {
            const sessions = await db
              .collection("sessions")
              .aggregate([
                { $sort: { startedAt: -1 } },
                {
                  $lookup: {
                    from: "samples",
                    localField: "_id",
                    foreignField: "sessionId",
                    as: "samples",
                  },
                },
                {
                  $project: {
                    _id: 0,
                    sessionId: "$_id",
                    startedAt: 1,
                    endedAt: 1,
                    colorCount: 1,
                    sampleCount: { $size: "$samples" },
                  },
                },
              ])
              .toArray();
            return json(res as ServerResponse, 200, { sessions });
          }

          if (samplesMatch) {
            const samples = await db
              .collection("samples")
              .find({ sessionId: samplesMatch[1] })
              .sort({ ts: 1 })
              .project({ _id: 0, ts: 1, colors: 1 })
              .toArray();
            return json(res as ServerResponse, 200, { samples });
          }

          json(res as ServerResponse, 404, { error: "not found" });
        } catch (err) {
          console.error("[recorder] /api/sessions failed:", err);
          json(res as ServerResponse, 500, { error: String(err) });
        }
      });

      route("/api/session/start", async (doc: SessionStart) => {
        const file = sessionFilePath(doc.sessionId, doc.startedAt);
        appendLine(file, { type: "session", ...doc });
        await persist({ op: "session-start", doc });
        console.log(`[recorder] session started → ${path.relative(".", file)}`);
        return { ok: true };
      });

      route("/api/samples", async (doc: Sample) => {
        appendLine(fileFor(doc.sessionId), { type: "sample", ...doc });
        await persist({ op: "sample", doc });
        return { ok: true };
      });

      route("/api/session/stop", async (doc: SessionStop) => {
        appendLine(fileFor(doc.sessionId), { type: "session-end", ...doc });
        await persist({ op: "session-stop", doc });
        sessionFiles.delete(doc.sessionId);
        console.log("[recorder] session stopped");
        return { ok: true };
      });
    },
  };
}
