import { Redis } from 'ioredis';

type QueueHandler = (payload: Record<string, unknown>) => Promise<void>;

class MonitoringQueueService {
  private redis: Redis | null = null;
  private memCache = new Map<string, { value: string; expiresAt: number }>();
  private handlers = new Map<string, QueueHandler>();
  private inMemoryQueue: Array<{ queue: string; payload: Record<string, unknown> }> = [];
  private processing = false;

  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl) {
      this.redis = new Redis(redisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: true,
      });
      this.redis.on('error', (err) => {
        console.error('[Redis] Connection warning (using local fallback if needed):', err.message);
      });
      this.redis.connect().catch(() => {
        // Fallback silently to in-memory cache/queue if Redis is unavailable
        this.redis = null;
      });
    }
  }

  isRedisConnected(): boolean {
    return Boolean(this.redis && this.redis.status === 'ready');
  }

  registerWorker(queueName: string, handler: QueueHandler): void {
    this.handlers.set(queueName, handler);
  }

  async enqueue(queueName: string, payload: Record<string, unknown>): Promise<void> {
    if (this.isRedisConnected() && this.redis) {
      try {
        await this.redis.lpush(`netwatch:queue:${queueName}`, JSON.stringify(payload));
      } catch {
        // fallback below
      }
    }
    this.inMemoryQueue.push({ queue: queueName, payload });
    void this.drainMemoryQueue();
  }

  private async drainMemoryQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.inMemoryQueue.length > 0) {
        const job = this.inMemoryQueue.shift();
        if (!job) continue;
        const handler = this.handlers.get(job.queue);
        if (handler) {
          try {
            await handler(job.payload);
          } catch (err) {
            console.error(`[Queue:${job.queue}] Worker error:`, err);
          }
        }
      }
    } finally {
      this.processing = false;
    }
  }

  async setCache(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    const serialized = JSON.stringify(value);
    if (this.isRedisConnected() && this.redis) {
      try {
        await this.redis.set(key, serialized, 'EX', ttlSeconds);
        return;
      } catch {
        // fallback
      }
    }
    this.memCache.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async getCache<T>(key: string): Promise<T | null> {
    if (this.isRedisConnected() && this.redis) {
      try {
        const raw = await this.redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        // fallback
      }
    }
    const entry = this.memCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      this.memCache.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }
}

export const jobQueue = new MonitoringQueueService();
