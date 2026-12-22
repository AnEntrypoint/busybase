export interface HookUser {
  id: string;
  email: string | null;
  role: string;
  user_metadata: Record<string, any>;
  app_metadata: Record<string, any>;
  created_at: string;
  [key: string]: any;
}

export interface HookContext {
  user: HookUser | null;
  method: string;
  req: Request;
}

export interface Hooks {
  onSignup?: (user: HookUser) => any;
  onSignin?: (user: HookUser) => any;
  onSignout?: (user: HookUser) => any;
  onEmailChange?: (user: HookUser, newEmail: string) => any;
  onPasswordReset?: (email: string, token: string) => any;
  onUserUpdate?: (user: HookUser, changes: Record<string, any>) => any;
  onRequest?: (req: Request) => Response | void | Promise<Response | void>;
  beforeInsert?: (table: string, rows: any[], ctx: HookContext) => any;
  afterInsert?: (rows: any[], table: string, ctx: HookContext) => any;
  beforeUpdate?: (table: string, rows: any[], changes: any, ctx: HookContext) => any;
  afterUpdate?: (rows: any[], table: string, ctx: HookContext) => any;
  beforeDelete?: (table: string, rows: any[], ctx: HookContext) => any;
  afterDelete?: (table: string, rows: any[], ctx: HookContext) => any;
  beforeSelect?: (params: Record<string, string>, table: string, ctx: HookContext) => any;
  afterSelect?: (rows: any[], table: string, ctx: HookContext) => any;
  sendEmail?: (opts: { to: string; subject: string; html: string; text?: string }) => any;
  onIssueSession?: (user: HookUser) => Record<string, any> | void | Promise<Record<string, any> | void>;
  canAccess?: (opts: { user: HookUser | null; table: string; method: string; req?: Request }) => any;
}

export declare const hooks: Hooks;
export declare const hooksLoadError: unknown;
export declare const fireHookOn: (h: Hooks, name: string, ...args: any[]) => Promise<string | null>;
export declare const pipeHookOn: (h: Hooks, name: string, value: any, ...args: any[]) => Promise<any>;
export declare const fireHook: (name: string, ...args: any[]) => Promise<string | null>;
export declare const pipeHook: (name: string, value: any, ...args: any[]) => Promise<any>;
export declare const sendEmailOn: (h: Hooks, to: string, subject: string, html: string, text?: string) => Promise<any>;
export declare const sendEmail: (to: string, subject: string, html: string, text?: string) => Promise<any>;
