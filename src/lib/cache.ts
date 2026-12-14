/** Least recently used entries first. Busy entries can temporarily exceed the limit. */
export class Recent<T> {
  private entries = new Map<string, T>();
  constructor(private limit: number, private busy?: (item: T, key: string) => boolean) {}

  peek(key: string) {
    return this.entries.get(key);
  }

  delete(key: string) {
    this.entries.delete(key);
  }

  use(key: string, create: () => T): T {
    const item = this.entries.has(key) ? this.entries.get(key)! : create();
    this.entries.delete(key);
    this.entries.set(key, item);
    this.trim(key);
    return item;
  }

  trim(keep?: string) {
    for (const [key, item] of this.entries) {
      if (this.entries.size <= this.limit) break;
      if (key !== keep && !this.busy?.(item, key)) this.entries.delete(key);
    }
  }
}
