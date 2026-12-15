import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { db, restoreSnapshot, transaction } from "./db";

const [, , file, option] = process.argv;
if (!file || !isAbsolute(file) || option !== "--apply") throw Error("需要显式指定已核实的历史快照绝对路径和 --apply");
const snapshot = JSON.parse(readFileSync(file,"utf8"));
if (snapshot.schemaVersion !== 2 || !Array.isArray(snapshot.records)) throw Error("快照格式无效");
transaction(()=>restoreSnapshot(snapshot.records));
db.close();
