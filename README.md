# More Hands CRM

The CRM website for Cody and OJ: Sales, Partners and Clients pipelines, company and people profiles, an activity timeline and tasks.

- **Hosting:** GitHub Pages (free). Every push to `main` goes live in about a minute.
- **Database and sign-in:** Supabase (free plan, Sydney). Sign-in is email + password (each person sets their own the first time; "Confirm email" is off in Supabase so no emails are needed). Only emails in the `allowed_users` table can see or change anything (rules in `setup.sql`).
- **No data lives in this repository.** It's only the website's code. `config.js` holds the Supabase project URL and its public "anon" key, which is safe to publish because the database rules do the locking. Never commit the `service_role` key.

## Set up (once)
1. Create a free Supabase project (region: Sydney).
2. SQL Editor: run `setup.sql`, then add the two team emails to `allowed_users` (step 5 at the bottom of the file).
3. Authentication > URL Configuration: set the Site URL to this site's address and add it to Redirect URLs.
4. Project Settings > API: copy the Project URL and the anon public key into `config.js`, push.
