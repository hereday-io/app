// The lifecycle email templates and renderer, shared with the edge
// function (supabase/functions/lifecycle-emails/copy.ts) so the admin
// editor previews exactly what sends. copy.ts is pure TypeScript with no
// Deno globals, so Vite and vitest load it as is.
export * from '../../supabase/functions/lifecycle-emails/copy.ts';
