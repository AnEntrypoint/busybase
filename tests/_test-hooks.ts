 
const tokens: string[] = [];

export const onPasswordReset = (email: string, token: string) => {
  tokens.push(token);
};

 
(globalThis as any).__test_reset_tokens = tokens;
