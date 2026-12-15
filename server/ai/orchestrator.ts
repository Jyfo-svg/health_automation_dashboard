import { execute, toolSchemas } from "./registry";
import type { HealthReader } from "./database";
import { limits, type AiProvider, type Conversation, type Dialogue, type ToolReply } from "./provider";
import { ToolError } from "./types";

export async function runAnalysis(reader: HealthReader, provider: AiProvider, prompt: string, history: Dialogue = []) {
  const context: Conversation = { prompt, history, tools: toolSchemas, turns: [] };
  let budget: number = limits.calls;
  for (;;) {
    const reply = await provider.complete(context);
    if ("text" in reply) return { provider:provider.name, text:reply.text, turns:context.turns };
    if (!reply.calls.length || reply.calls.length > budget || context.turns.length >= limits.rounds) throw new ToolError("call_limit");
    budget -= reply.calls.length;
    const replies = reply.calls.map((call): ToolReply => {
      try {
        return { id:call.id, name:call.name, result:execute(reader,call.name,call.arguments) };
      } catch (e) {
        return { id:call.id, name:call.name, result:{success:false, error:e instanceof ToolError ? e.code : "database_error"} };
      }
    });
    context.turns.push({calls:reply.calls,replies,content:reply.content});
  }
}
