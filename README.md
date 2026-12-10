# ClassCheck

A teacher creates an assignment, students turn in essays, and the teacher checks the whole class with [Pangram](https://www.pangram.com) to see which essays likely used AI, then grades and returns each one.

**Supabase features used**
- **Database (Postgres + RLS):** `assignments` and `submissions` tables, with Pangram results stored as JSON.
- **Edge Function:** `check-ai` calls Pangram's API with a server-side secret, so the key never reaches the browser.
- **Realtime:** the teacher's list updates live as each check finishes.

## Run it

1. In Supabase, run `supabase/migrations/20261210000000_init.sql` (SQL editor or `supabase db push`).
2. Deploy the function: `supabase functions deploy check-ai --no-verify-jwt`, then `supabase secrets set PANGRAM_API_KEY=...`.
3. Put your project URL and anon key in `config.js`.
4. Serve the folder: `npx serve .` and open the URL.

Sample essays: the human ones are public-domain excerpts from Project Gutenberg, the AI ones were written by Claude, and the mixed one combines both.
