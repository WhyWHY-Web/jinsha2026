import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { EngineeringCatalog } from "../data/engineering/types.ts";
import { inStudyDate, inStudyYear } from "./study-window.ts";

export async function getEngineeringCatalog(dataDir: string): Promise<EngineeringCatalog> {
  const archive = await readFile(join(dataDir, "engineering", "catalog.json"), "utf8");
  const catalog = JSON.parse(archive) as EngineeringCatalog;
  if (!inStudyYear(catalog.baselineYear)) throw new Error("工程年报不在研究期内");
  return {
    ...catalog,
    projects: catalog.projects.map(({ firstOperationYear, ...project }) =>
      inStudyYear(firstOperationYear) ? { ...project, firstOperationYear } : project
    ),
    dispatch: catalog.dispatch.filter(entry => inStudyDate(entry.date)),
  };
}
