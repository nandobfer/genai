import type { Filter, UpdateFilter } from 'mongodb';

type Document = Record<string, unknown>;

export class MemoryCollection<T extends Document> {
  readonly documents: T[] = [];

  constructor(initialDocuments: T[] = []) {
    this.documents.push(...initialDocuments);
  }

  async createIndex(): Promise<string> {
    return 'index';
  }

  async insertOne(document: T): Promise<{ insertedId: string }> {
    this.documents.push(structuredClone(document));
    return { insertedId: String(this.documents.length) };
  }

  async findOne(filter: Filter<T>): Promise<T | null> {
    return this.documents.find((document) => matches(document, filter as Document)) ?? null;
  }

  async updateOne(filter: Filter<T>, update: UpdateFilter<T>, options?: { upsert?: boolean }): Promise<unknown> {
    const document = this.documents.find((item) => matches(item, filter as Document));

    if (!document && options?.upsert) {
      const inserted = { ...(filter as Document) } as T;
      applyUpdate(inserted, update as Document);
      this.documents.push(inserted);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }

    if (!document) {
      return { matchedCount: 0, modifiedCount: 0 };
    }

    applyUpdate(document, update as Document);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function matches(document: Document, filter: Document): boolean {
  return Object.entries(filter).every(([key, value]) => document[key] === value);
}

function applyUpdate(document: Document, update: Document): void {
  const setOnInsert = update.$setOnInsert as Document | undefined;
  if (setOnInsert) {
    for (const [key, value] of Object.entries(setOnInsert)) {
      if (document[key] === undefined) {
        document[key] = value;
      }
    }
  }

  const set = update.$set as Document | undefined;
  if (set) {
    Object.assign(document, set);
  }

  const inc = update.$inc as Record<string, number> | undefined;
  if (inc) {
    for (const [key, value] of Object.entries(inc)) {
      document[key] = Number(document[key] ?? 0) + value;
    }
  }
}
