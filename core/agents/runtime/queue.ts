/* Agent task queue — serializes task execution per agent. A task enqueued
   while another runs for the same agent waits (status stays "queued"); a
   failed task never blocks the queue. Depth is bounded; a full queue rejects
   new work instead of silently dropping it. */

export type QueueTaskStatus = "queued" | "running";

export interface QueuedTask {
  id: string;
  agentId: string;
  enqueuedAt: number;
  startedAt: number | null;
  status: QueueTaskStatus;
  /** Runs exactly once, by the drain loop. */
  run(): Promise<unknown>;
}

export const MAX_QUEUE_DEPTH = 10;

type Entry = QueuedTask & {
  resolve(value: unknown): void;
  reject(err: unknown): void;
};

export class AgentTaskQueue {
  private queues = new Map<string, Entry[]>();
  private pending = new Map<string, number>();
  private draining = new Set<string>();

  /** Queue a task; the returned promise settles when the task runs. */
  enqueue(task: QueuedTask): Promise<unknown> {
    const inFlight = this.pending.get(task.agentId) ?? 0;
    if (inFlight >= MAX_QUEUE_DEPTH) {
      return Promise.reject(new Error("task queue full"));
    }
    this.pending.set(task.agentId, inFlight + 1);
    const list = this.queues.get(task.agentId) ?? [];
    let resolveOutcome!: (v: unknown) => void;
    let rejectOutcome!: (e: unknown) => void;
    const outcome = new Promise<unknown>((res, rej) => {
      resolveOutcome = res;
      rejectOutcome = rej;
    });
    const entry: Entry = {
      ...task,
      startedAt: null,
      status: "queued",
      resolve: resolveOutcome,
      reject: rejectOutcome,
    };
    list.push(entry);
    this.queues.set(task.agentId, list);
    if (!this.draining.has(task.agentId)) {
      this.draining.add(task.agentId);
      void this.drain(task.agentId).finally(() => this.draining.delete(task.agentId));
    }
    return outcome;
  }

  /** Number of tasks queued or running for an agent. */
  depth(agentId: string): number {
    return this.pending.get(agentId) ?? 0;
  }

  totalDepth(): number {
    let n = 0;
    for (const count of this.pending.values()) n += count;
    return n;
  }

  private async drain(agentId: string): Promise<void> {
    for (;;) {
      const list = this.queues.get(agentId);
      const task = list?.shift();
      if (!task) {
        this.queues.delete(agentId);
        return;
      }
      task.startedAt = Date.now();
      task.status = "running";
      try {
        task.resolve(await task.run());
      } catch (err) {
        task.reject(err);
      } finally {
        const remaining = (this.pending.get(agentId) ?? 1) - 1;
        if (remaining <= 0) this.pending.delete(agentId);
        else this.pending.set(agentId, remaining);
      }
    }
  }
}