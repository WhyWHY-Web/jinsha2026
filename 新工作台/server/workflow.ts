import {climateYears,inStudyYear,studyWindow} from './study-window.ts'
import type { IncomingMessage } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { amendmentFrom,amendmentPreview,revisionFrom,workflowOverrides,WorkflowError } from './workflow-core.ts';
import type { ClimateRow,Field,JournalEntry,WorkflowStation as Station,ClimateOverrides } from './workflow-core.ts';
export { WorkflowError } from './workflow-core.ts';
export type { ClimateOverrides } from './workflow-core.ts';

type JournalRow = {
  id: number; target_ids: string; field: Field; year: number; value: number;
  source: string; reason: string; created_at: string; reverted: number; reverted_at:string|null;
};
type Revision = { revision: number };

export async function readJsonBody(request: IncomingMessage, limit=16384): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "")) {
    throw new WorkflowError("请求需使用 JSON", 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > limit) throw new WorkflowError("提交内容过长", 413);
    chunks.push(part);
  }
  let data: unknown;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new WorkflowError("无法解析 JSON");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new WorkflowError("需要一个 JSON 对象");
  return data as Record<string, unknown>;
}

function fromRow(row: JournalRow): JournalEntry {
  return {
    id: row.id, stationIds: JSON.parse(row.target_ids), field: row.field, year: row.year, value: row.value,
    source: row.source, reason: row.reason, createdAt: row.created_at, reverted: Boolean(row.reverted), revertedAt:row.reverted_at,
  };
}

export function createWorkflow(root: string, databasePath: string) {
  let db: DatabaseSync | undefined;
  let initializedSources: Promise<{ stations: Station[]; climate: ClimateRow[] }> | undefined;

  function database() {
    if (db) return db;
    const opened = new DatabaseSync(databasePath);
    opened.exec(`
      PRAGMA busy_timeout = 3500;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS revisions (singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO revisions VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS amendments (
        id INTEGER PRIMARY KEY, target_ids TEXT NOT NULL, field TEXT NOT NULL, year INTEGER NOT NULL,
        value REAL NOT NULL, source TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
        reverted INTEGER NOT NULL DEFAULT 0 CHECK(reverted IN (0,1)), reverted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS amendments_by_year ON amendments(year, reverted, id);
    `);
    db = opened;
    return opened;
  }

  function sources() {
    if (!initializedSources) {
      const json = async (name: string) => JSON.parse((await readFile(join(root, name), "utf8")).replace(/^\uFEFF/, ""));
      initializedSources = Promise.all([json("stations.json"), json("climate_annual.json")])
        .then(([registry, climate]) => ({ stations: registry.stations as Station[], climate: climateYears(climate as ClimateRow[]) }))
        .catch(error => { initializedSources = undefined; throw error; });
    }
    return initializedSources;
  }

  const revision = () => (database().prepare("SELECT revision FROM revisions WHERE singleton=1").get() as Revision).revision;

  function list() {
    return {
      revision: revision(),
      entries: (database().prepare("SELECT * FROM amendments WHERE year BETWEEN ? AND ? ORDER BY id DESC LIMIT 100").all(studyWindow.from,studyWindow.to) as unknown as JournalRow[]).map(fromRow),
    };
  }

  function overrides(year: number): ClimateOverrides {
    const rows = database().prepare("SELECT * FROM amendments WHERE year=? AND reverted=0 ORDER BY id").all(year) as unknown as JournalRow[];
    return workflowOverrides(rows.map(fromRow),year);
  }

  function stationSeries(id: string, field: Field) {
    const rows = database().prepare(`SELECT a.year, a.value FROM amendments AS a, json_each(a.target_ids) AS target
      WHERE a.reverted=0 AND a.field=? AND target.value=? ORDER BY a.id`).all(field,id) as Array<{year:number;value:number}>;
    return new Map(rows.filter(row=>inStudyYear(row.year)).map(row=>[row.year,row.value]));
  }

  function transact(expected: number, operation: (connection: DatabaseSync) => void) {
    const connection = database();
    connection.exec("BEGIN IMMEDIATE");
    try {
      if (revision() !== expected) throw new WorkflowError("记录已更新，请重新预览后提交", 409);
      operation(connection);
      connection.exec("UPDATE revisions SET revision=revision+1 WHERE singleton=1");
      connection.exec("COMMIT");
    } catch (error) {
      connection.exec("ROLLBACK");
      throw error;
    }
    return list();
  }

  async function preview(input: Record<string, unknown>) {
    const { stations, climate } = await sources();
    const change = amendmentFrom(input, stations, climate);
    return amendmentPreview(change,stations,climate,overrides(change.year),revision());
  }

  async function commit(input: Record<string, unknown>) {
    const {stations,climate}=await sources();
    const change = amendmentFrom(input, stations, climate);
    return transact(revisionFrom(input), connection => {
      connection.prepare(`INSERT INTO amendments (target_ids, field, year, value, source, reason, created_at)
        VALUES (?,?,?,?,?,?,?)`).run(JSON.stringify(change.stationIds), change.field, change.year,
        change.value, change.source, change.reason, new Date().toISOString());
    });
  }

  function revert(id: number, input: Record<string, unknown>) {
    return transact(revisionFrom(input), connection => {
      const result = connection.prepare("UPDATE amendments SET reverted=1, reverted_at=? WHERE id=? AND reverted=0 AND year BETWEEN ? AND ?")
        .run(new Date().toISOString(), id, studyWindow.from, studyWindow.to);
      if (!result.changes) throw new WorkflowError("修正记录不存在或已经撤销", 404);
    });
  }

  return { list, preview, commit, revert, overrides, revision, stationSeries, sources };
}
