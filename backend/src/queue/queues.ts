/**
 * BullMQ queue factory. Phase 1 ships the plumbing and one real job type (`project-analysis`)
 * whose processor will be implemented in Phase 2. Submitting with Redis down returns an
 * explicit `not_configured` result instead of a fabricated job id.
 */

import { Queue } from 'bullmq';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';
import { getRedisClient, checkRedis } from './connection.js';

const logger = createChildLogger('queue:factory');

export const QUEUE_NAMES = {
  projectAnalysis: 'project-analysis',
  videoGeneration: 'video-generation',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

const queues = new Map<string, Queue>();

/** BullMQ requires maxRetriesPerRequest=null; create a dedicated connection. */
function queueConnection(): unknown {
  const env = getEnv();
  const client = getRedisClient();
  // Reuse the shared client when it is usable; otherwise hand BullMQ the URL to manage.
  if (client.status === 'ready' || client.status === 'connecting' || client.status === 'connect') {
    return client;
  }
  return { url: env.REDIS_URL, maxRetriesPerRequest: null };
}

export function getQueue(name: QueueName): Queue {
  const existing = queues.get(name);
  if (existing) return existing;

  const queue = new Queue(name, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    connection: queueConnection() as any,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 3600, count: 200 },
      removeOnFail: { age: 86_400 },
    },
  });
  queues.set(name, queue);
  return queue;
}

export interface EnqueueResult {
  available: boolean;
  jobId?: string;
  reason?: string;
}

/** Enqueue a job, reporting honestly when the queue backend is unreachable. */
export async function enqueue(
  name: QueueName,
  jobName: string,
  data: Record<string, unknown>,
): Promise<EnqueueResult> {
  const redis = await checkRedis();
  if (!redis.connected) {
    return { available: false, reason: redis.detail };
  }
  try {
    const job = await getQueue(name).add(jobName, data);
    logger.info({ queue: name, jobName, jobId: job.id }, 'job enqueued');
    return { available: true, jobId: String(job.id) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ queue: name, jobName, err: message }, 'failed to enqueue job');
    return { available: false, reason: message };
  }
}

export async function queueDepth(name: QueueName): Promise<{ available: boolean; counts?: Record<string, number>; reason?: string }> {
  const redis = await checkRedis();
  if (!redis.connected) return { available: false, reason: redis.detail };
  try {
    const counts = await getQueue(name).getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
    return { available: true, counts: counts as Record<string, number> };
  } catch (error) {
    return { available: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((queue) => queue.close().catch(() => undefined)));
  queues.clear();
}
