import { randomUUID } from 'node:crypto';

export class SessionManager<T> {
  private readonly sessions = new Map<string, T>();

  create(session: T): string {
    const id = randomUUID();
    this.sessions.set(id, session);
    return id;
  }

  get(sessionId: string): T | undefined {
    return this.sessions.get(sessionId);
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}
