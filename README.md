# Donors and Funding Opportunity

A private funding directory for Comboni Missionaries, built with Express, EJS and Supabase. Members can find funders, fellowships and search platforms; the administrator alone creates member access, maintains records and sends invitations.

## Phase 1 setup

1. Install Node.js 18 or newer and run `npm install`.
2. Copy `.env.example` to `.env`. Set the Supabase project URL, anon or publishable key (`SUPABASE_ANON_KEY` or `PUBLIC_KEY`), service-role key, a long random `SESSION_SECRET`, and `APP_URL` to the app's public base URL.
3. Run `supabase/schema.sql` in the Supabase SQL Editor. Re-run it for an existing installation to add the first-login password flag, published project applications, imported-project source details, notifications, profile preferences and private profile-avatar storage, project milestones, pledge tracking, conversations and messages, saved searches, audit history, and Realtime publication entries; the script requests a PostgREST schema-cache reload at the end.
4. Set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `ADMIN_FULL_NAME` in `.env`, then run `npm run create-admin` to create or update the initial active administrator account. Run this only after the schema has been applied; it is safe to re-run.
5. In Supabase Auth settings, disable public sign-ups and configure invitation email delivery and the allowed redirect URL (`APP_URL` + `/login`). Only administrators can create or invite members; admin-created accounts must change their temporary password before accessing the dashboard.
6. Start the server with `npm start` and open `http://localhost:3000`.
7. Sign in as administrator, create member accounts with temporary passwords or send email invitations from `/admin`, publish campaign ads and project ideas, review project applications, and upload CSV or XLSX records. Members must change admin-set temporary passwords at first sign-in. Applications and decision/process updates create notifications for the relevant member and administrator.

The database schema creates the funding directory and project/application tables, plus notifications, preferences, private profile-avatar storage, milestones, pledges, conversations, saved searches, audit logs, and administrator-only funding database references. Members can upload a JPEG, PNG or WebP profile picture up to 2 MB; images are stored in a private Supabase Storage bucket and displayed using temporary signed URLs. Members can submit project ideas, apply to published projects, track milestones and record pledges. Pledges are tracking records only; the app does not collect or process payments. Members can discuss projects and exchange private messages with administrators. In-app notifications, saved funding searches, profile settings and admin analytics are available from the dashboard. Password changes require the current password except during the mandatory first-login change. Live updates use Supabase Realtime with polling fallback when a WebSocket connection is unavailable.

Apply the complete `supabase/schema.sql` before deploying these features. Admin analytics, conversations, pledges, milestones and audit history depend on the added tables and policies. The SQL migration script is idempotent and can be re-run against an existing installation.

## Import format

The first sheet of an XLSX workbook or a CSV file is accepted (maximum 10 MB, 5,000 data rows and 200 columns). Import supports column mapping and previews up to 10 rows. Existing IDs are updated; new IDs are inserted. Required fields are `id`, `name`, `record_type`, `church_status` and `primary_category`. List fields such as `countries_funded` and `sectors` may use commas, semicolons or `|` between values. Boolean fields accept `true` or `false`. Unreviewed rows default to `tags_check = "Auto-filled - verify"`.

To load the supplied tab-separated Comboni Funding Database text export, first re-run `supabase/schema.sql`, then run `npm run import-funding-database -- "C:\path\to\Pasted text #1.txt"`. Run `npm run import-funding-database -- --dry-run "C:\path\to\Pasted text #1.txt"` to validate counts without writing. Use `npm run import-funding-database -- --sources-only` to upsert just the source inventory. The importer upserts aligned master records, excluded/not-eligible entries, search-platform references, and the 15-file source inventory plus its 19 November 2026 web check. Existing record IDs are updated; derived summary and deadline views are not duplicated as separate entries.

To load the supplied 54-project list, re-run `supabase/schema.sql`, run `npm run import-projects` to validate the rows, then run `npm run import-projects -- --apply` to insert them into `project_ideas`. The importer is safe to re-run and does not overwrite existing imported projects. It preserves the original category, status, target group, budget text, funders/donors and source reference; only explicitly USD-denominated amounts populate `budget_usd`. Projects are created as unpublished administrator drafts, and are visible in the administrator project board at `/projects`.

Record contacts and other donor details are accessible only to authenticated, active members. Supabase row-level security also limits record changes to administrators, project publication to administrators, and applications to their applicant and administrators. The service-role key is used only on the server for invitations, live update subscriptions and bulk imports; never expose it to browser code.

## Deployment

The included Express in-memory session store is suitable for local development only. Use a persistent production session store, HTTPS, a strong `SESSION_SECRET`, and an appropriately restricted Supabase service-role key before deployment. `APP_URL` must match an allowed Supabase Auth redirect URL.
