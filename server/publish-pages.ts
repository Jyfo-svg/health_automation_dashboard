import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { exportSnapshot } from "./exportSnapshot";

function git(...args: string[]) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function publishSnapshotToGitHub(): { pushed: boolean; message: string } {
  const { count } = exportSnapshot();
  if (!existsSync(".git")) {
    return {
      pushed: false,
      message: `已导出 ${count} 天快照（当前目录尚未初始化 Git 仓库）`,
    };
  }
  try {
    git("add", "public/data/health-snapshot.json");
    const status = git("status", "--porcelain", "public/data/health-snapshot.json");
    if (!status) {
      return { pushed: false, message: "快照内容无变化，跳过 GitHub 推送" };
    }
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    git("commit", "-m", `chore: update health snapshot (${stamp})`);
    git("push");
    return {
      pushed: true,
      message: `已推送 ${count} 天健康快照至 GitHub，Pages 将自动更新`,
    };
  } catch (e) {
    return {
      pushed: false,
      message: `GitHub 自动推送未完成（不影响本地数据）: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const res = publishSnapshotToGitHub();
  console.log((res.pushed ? "🚀 " : "ℹ️ ") + res.message);
}
