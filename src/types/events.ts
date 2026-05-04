export type ClientEventType =
  | 'client.start'
  | 'client.audio'
  | 'client.stop'
  | 'client.interrupt'
  | 'client.context';

export type ServerEventType =
  | 'server.ready'
  | 'server.partial_text'
  | 'server.final_text'
  | 'server.audio'
  | 'server.error'
  | 'server.metrics'
  | 'server.state'
  | 'server.context_added';

export interface ClientEvent {
  type: ClientEventType;
  payload?: Record<string, unknown>;
}

export interface ServerEvent {
  type: ServerEventType;
  payload?: Record<string, unknown>;
}
