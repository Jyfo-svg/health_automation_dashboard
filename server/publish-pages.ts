import { pathToFileURL } from "node:url";
import { exportSnapshot } from "./exportSnapshot";

// Publishing stays disabled until the divergent branches and both snapshots are reviewed.
export function publishSnapshotToGitHub() {
  const { count } = exportSnapshot();
  return {pushed:false, message:"本地快照已更新 "+count+" 天，远程发布已停用"};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(publishSnapshotToGitHub().message);
