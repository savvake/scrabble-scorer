export class SlidingWindowLimiter {
  private buckets = new Map<string, {timestamps: number[]; windowMs: number}>();
  private checkCount = 0;

  check(key: string, maxRequests: number, windowMs: number, nowMs = Date.now()): boolean {
    this.checkCount += 1;
    if (this.checkCount % 100 === 0 || this.buckets.size > 200) {
      this.pruneStale(nowMs);
    }

    const cutoff = nowMs - windowMs;
    const prev = this.buckets.get(key)?.timestamps ?? [];
    const active = prev.filter((ts) => ts > cutoff);
    if (active.length >= maxRequests) {
      if (active.length > 0) {
        this.buckets.set(key, {timestamps: active, windowMs});
      } else {
        this.buckets.delete(key);
      }
      return false;
    }
    active.push(nowMs);
    this.buckets.set(key, {timestamps: active, windowMs});
    return true;
  }

  pruneStale(nowMs = Date.now()): number {
    let removed = 0;
    for (const [k, entry] of this.buckets.entries()) {
      const cutoff = nowMs - entry.windowMs;
      const latest = entry.timestamps[entry.timestamps.length - 1];
      if (latest === undefined || latest <= cutoff) {
        this.buckets.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  size(): number {
    return this.buckets.size;
  }

  clear(): void {
    this.buckets.clear();
    this.checkCount = 0;
  }
}
