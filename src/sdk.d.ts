export interface BBSession {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  expires_in?: number;
  expires_at?: number;
  user?: any;
  [key: string]: any;
}

export interface BBResult<T = any> {
  data: T;
  error: any;
  count?: number;
}

export interface BBClient {
  from(table: string): any;
  auth: any;
  channel(name: string): any;
  removeAllChannels(): void;
}

declare const BB: (url: string, key: string) => BBClient;

export default BB;
export { BB as createClient };
