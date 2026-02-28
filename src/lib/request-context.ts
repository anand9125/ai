import { AsyncLocalStorage } from "async_hooks";

const requestUserIdStorage = new AsyncLocalStorage<string>();

export function getRequestUserId(): string | null {
  return requestUserIdStorage.getStore() ?? null;
}

export function runWithRequestUserId<T>(userId: string, fn: () => T): T {
  return requestUserIdStorage.run(userId, fn);
}

export async function runWithRequestUserIdAsync<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return requestUserIdStorage.run(userId, fn);
}
