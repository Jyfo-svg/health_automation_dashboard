import type { toolSchemas } from "./registry";
import type { Result, ToolError } from "./types";

export type Call = { id: string; name: string; arguments: unknown; rawArguments?: string };
export type Reply = { calls: Call[]; content?: string } | { text: string };
export type ToolReply = { id: string; name: string; result: Result | {success:false; error:ToolError["code"]} };
export type Dialogue = {role: "user" | "assistant"; content: string}[];
export type Conversation = { prompt: string; history?: Dialogue; tools: typeof toolSchemas; turns: {calls: Call[]; replies: ToolReply[]; content?: string}[] };
export const limits = { rounds: 2, calls: 4 } as const;
export interface AiProvider {
  readonly name: string;
  complete(context: Conversation): Promise<Reply>;
  stream(context: Conversation): AsyncIterable<Reply>;
}

// Scripted requests exercise the same dispatcher a remote provider would use.
export class MockAiProvider implements AiProvider {
  readonly name = "development-mock";
  constructor(private readonly script: Call[][]) {}
  async complete(context: Conversation): Promise<Reply> {
    const calls = this.script[context.turns.length];
    if (calls) return { calls };
    const replies = context.turns.flatMap(t => t.replies);
    const passed = replies.filter(r => r.result.success).length;
    const evidence = replies.flatMap(({result}) => result.success
      ? [`${result.tool} 有数据的日期样本为 ${result.metadata.sampleCount} 个，缺失 ${result.metadata.missingCount} 个。`]
      : []);
    return { text: [`开发 Mock：工具调用 ${replies.length} 次，成功 ${passed} 次。`, ...evidence].join(" ") };
  }
  async *stream(context: Conversation) { yield await this.complete(context); }
}
